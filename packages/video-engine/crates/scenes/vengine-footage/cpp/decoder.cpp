#include "vengine-footage/cpp/decoder.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <stdexcept>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/imgutils.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}

namespace vengine {

namespace {

// When skipping ahead by more than this (seconds), seeks again instead of decoding on.
constexpr double kForwardDecodeLimit = 2.0;
// Tolerance for comparing frame times (seconds)
constexpr double kEps = 1e-4;

std::string av_err(int code) {
  char buf[AV_ERROR_MAX_STRING_SIZE] = {0};
  av_strerror(code, buf, sizeof buf);
  return buf;
}

}

Decoder::Decoder(const std::string &path, uint32_t out_w, uint32_t out_h)
    : path_(path), out_w_(out_w), out_h_(out_h) {
  auto fail = [&](const std::string &what) {
    release();
    throw std::runtime_error(path_ + ": " + what);
  };
  if (out_w_ == 0 || out_h_ == 0) fail("output size is 0");

  int r = avformat_open_input(&fmt_, path_.c_str(), nullptr, nullptr);
  if (r < 0) fail("cannot open the clip (" + av_err(r) + ")");
  r = avformat_find_stream_info(fmt_, nullptr);
  if (r < 0) fail("cannot read the stream information (" + av_err(r) + ")");

  const AVCodec *codec = nullptr;
  stream_ = av_find_best_stream(fmt_, AVMEDIA_TYPE_VIDEO, -1, -1, &codec, 0);
  if (stream_ < 0 || codec == nullptr) fail("no video stream");
  AVStream *st = fmt_->streams[stream_];
  if (st->disposition & AV_DISPOSITION_ATTACHED_PIC) fail("no video stream (cover art only)");

  ctx_ = avcodec_alloc_context3(codec);
  if (ctx_ == nullptr) fail("cannot create the codec context");
  r = avcodec_parameters_to_context(ctx_, st->codecpar);
  if (r < 0) fail("codec setup failed (" + av_err(r) + ")");
  ctx_->thread_count = 1;
  r = avcodec_open2(ctx_, codec, nullptr);
  if (r < 0) fail("cannot open the codec (" + av_err(r) + ")");

  pkt_ = av_packet_alloc();
  cur_ = av_frame_alloc();
  next_ = av_frame_alloc();
  if (pkt_ == nullptr || cur_ == nullptr || next_ == nullptr) fail("memory allocation failed");

  tb_ = av_q2d(st->time_base);
  start_pts_ = st->start_time == AV_NOPTS_VALUE ? 0 : st->start_time;
  if (st->duration != AV_NOPTS_VALUE && st->duration > 0) {
    duration_ = st->duration * tb_;
  } else if (fmt_->duration != AV_NOPTS_VALUE && fmt_->duration > 0) {
    duration_ = static_cast<double>(fmt_->duration) / AV_TIME_BASE;
  }
}

Decoder::~Decoder() { release(); }

uint32_t Decoder::video_width() const { return ctx_ != nullptr && ctx_->width > 0 ? static_cast<uint32_t>(ctx_->width) : 0; }
uint32_t Decoder::video_height() const { return ctx_ != nullptr && ctx_->height > 0 ? static_cast<uint32_t>(ctx_->height) : 0; }

void Decoder::release() noexcept {
  sws_freeContext(sws_);
  sws_ = nullptr;
  av_frame_free(&cur_);
  av_frame_free(&next_);
  av_packet_free(&pkt_);
  avcodec_free_context(&ctx_);
  avformat_close_input(&fmt_);
}

double Decoder::duration() const { return duration_; }

double Decoder::position() const { return have_cur_ ? cur_t_ : -1.0; }

double Decoder::time_of(const AVFrame *f) const {
  int64_t ts = f->best_effort_timestamp;
  if (ts == AV_NOPTS_VALUE) ts = f->pts;
  if (ts == AV_NOPTS_VALUE) return have_cur_ ? cur_t_ : 0.0;
  return (ts - start_pts_) * tb_;
}

// Decodes the next single frame into dst. false at the end or when nothing more can be decoded.
bool Decoder::decode_next(AVFrame *dst) {
  for (;;) {
    int r = avcodec_receive_frame(ctx_, dst);
    if (r == 0) return true;
    if (r != AVERROR(EAGAIN) || eof_sent_) return false;
    for (;;) {
      r = av_read_frame(fmt_, pkt_);
      if (r < 0) {
        avcodec_send_packet(ctx_, nullptr);
        eof_sent_ = true;
        break;
      }
      if (pkt_->stream_index == stream_) {
        avcodec_send_packet(ctx_, pkt_);
        av_packet_unref(pkt_);
        break;
      }
      av_packet_unref(pkt_);
    }
  }
}

void Decoder::seek(double t) {
  int64_t ts = start_pts_ + static_cast<int64_t>(std::max(0.0, t) / tb_);
  if (av_seek_frame(fmt_, stream_, ts, AVSEEK_FLAG_BACKWARD) < 0) {
    av_seek_frame(fmt_, stream_, start_pts_, AVSEEK_FLAG_BACKWARD);
  }
  avcodec_flush_buffers(ctx_);
  eof_sent_ = false;
  have_cur_ = false;
  rgba_valid_ = false;
  have_next_ = decode_next(next_);
  if (have_next_) next_t_ = time_of(next_);
  positioned_ = true;
}

// Moves cur_ to the frame visible at time t. false when there is no frame at all.
bool Decoder::advance_to(double t) {
  bool need_seek = !positioned_ || (have_cur_ && t < cur_t_ - kEps) ||
                   (have_cur_ && t > cur_t_ + kForwardDecodeLimit) ||
                   (!have_cur_ && !have_next_);
  if (need_seek) seek(t);
  while (have_next_ && next_t_ <= t + kEps) {
    std::swap(cur_, next_);
    cur_t_ = next_t_;
    have_cur_ = true;
    rgba_valid_ = false;
    av_frame_unref(next_);
    have_next_ = decode_next(next_);
    if (have_next_) next_t_ = time_of(next_);
  }
  if (!have_cur_ && have_next_) {
    std::swap(cur_, next_);
    cur_t_ = next_t_;
    have_cur_ = true;
    rgba_valid_ = false;
    av_frame_unref(next_);
    have_next_ = decode_next(next_);
    if (have_next_) next_t_ = time_of(next_);
  }
  return have_cur_;
}

// Converts cur_ to rgba_, fitted to cover and cropped at the center.
void Decoder::convert() {
  const int sw = cur_->width, sh = cur_->height;
  const double scale = std::max(static_cast<double>(out_w_) / sw, static_cast<double>(out_h_) / sh);
  const int dw = std::max<int>(out_w_, static_cast<int>(std::lround(sw * scale)));
  const int dh = std::max<int>(out_h_, static_cast<int>(std::lround(sh * scale)));
  const auto fmt = static_cast<AVPixelFormat>(cur_->format);

  sws_ = sws_getCachedContext(sws_, sw, sh, fmt, dw, dh, AV_PIX_FMT_RGBA, SWS_BICUBIC, nullptr, nullptr, nullptr);
  if (sws_ == nullptr) throw std::runtime_error(path_ + ": cannot prepare color conversion");
  const int src_cs = cur_->colorspace == AVCOL_SPC_BT709 ? SWS_CS_ITU709 : SWS_CS_DEFAULT;
  const int src_full = cur_->color_range == AVCOL_RANGE_JPEG ? 1 : 0;
  sws_setColorspaceDetails(sws_, sws_getCoefficients(src_cs), src_full, sws_getCoefficients(SWS_CS_DEFAULT), 1, 0,
                           1 << 16, 1 << 16);

  const bool crop = dw != static_cast<int>(out_w_) || dh != static_cast<int>(out_h_);
  rgba_.resize(static_cast<size_t>(out_w_) * out_h_ * 4);
  uint8_t *dst = rgba_.data();
  int dst_stride = static_cast<int>(out_w_) * 4;
  if (crop) {
    scaled_.resize(static_cast<size_t>(dw) * dh * 4);
    dst = scaled_.data();
    dst_stride = dw * 4;
  }
  uint8_t *planes[4] = {dst, nullptr, nullptr, nullptr};
  int strides[4] = {dst_stride, 0, 0, 0};
  sws_scale(sws_, cur_->data, cur_->linesize, 0, sh, planes, strides);

  if (crop) {
    const size_t x0 = static_cast<size_t>(dw - static_cast<int>(out_w_)) / 2;
    const size_t y0 = static_cast<size_t>(dh - static_cast<int>(out_h_)) / 2;
    const size_t row = static_cast<size_t>(out_w_) * 4;
    for (size_t y = 0; y < out_h_; ++y) {
      std::memcpy(rgba_.data() + y * row, scaled_.data() + ((y0 + y) * dw + x0) * 4, row);
    }
  }
  const AVPixFmtDescriptor *desc = av_pix_fmt_desc_get(fmt);
  if (desc != nullptr && (desc->flags & AV_PIX_FMT_FLAG_ALPHA)) {
    for (size_t i = 3; i < rgba_.size(); i += 4) rgba_[i] = 255;
  }
  rgba_valid_ = true;
}

const std::vector<uint8_t> *Decoder::frame(double t) noexcept {
  try {
    if (!advance_to(t)) return nullptr;
    if (!rgba_valid_) convert();
    return &rgba_;
  } catch (...) {
    return nullptr;
  }
}

rust::Vec<uint8_t> Decoder::frame_at(double seconds) noexcept {
  rust::Vec<uint8_t> v;
  const size_t n = static_cast<size_t>(out_w_) * out_h_ * 4;
  try {
    v.reserve(n);
    const std::vector<uint8_t> *f = frame(seconds);
    if (f != nullptr) {
      for (uint8_t b : *f) v.push_back(b);
    } else {
      for (size_t i = 0; i < n; ++i) v.push_back((i % 4 == 3) ? 255 : 0);
    }
  } catch (...) {
  }
  return v;
}

bool Decoder::frame_into(double seconds, rust::Slice<uint8_t> out) noexcept {
  if (out.size() != static_cast<size_t>(out_w_) * out_h_ * 4) return false;
  const std::vector<uint8_t> *f = frame(seconds);
  if (f == nullptr) return false;
  std::memcpy(out.data(), f->data(), f->size());
  return true;
}

std::unique_ptr<Decoder> new_decoder(rust::Str path, uint32_t w, uint32_t h) {
  return std::make_unique<Decoder>(std::string(path), w, h);
}

}
