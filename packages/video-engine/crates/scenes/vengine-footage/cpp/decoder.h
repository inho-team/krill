#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "rust/cxx.h"

struct AVFormatContext;
struct AVCodecContext;
struct AVFrame;
struct AVPacket;
struct SwsContext;

namespace vengine {

// Opens one clip on one thread and converts the frame at the requested time to opaque RGBA.
class Decoder {
public:
  // Failure to open, no video stream and no codec are reported as a std::runtime_error with the path.
  Decoder(const std::string &path, uint32_t out_w, uint32_t out_h);
  ~Decoder();
  Decoder(const Decoder &) = delete;
  Decoder &operator=(const Decoder &) = delete;

  // Length of the video stream (seconds)
  double duration() const;
  // Size of the original video (px). Used to compute fit "contain".
  uint32_t video_width() const;
  uint32_t video_height() const;
  // Time of the frame currently held (seconds). -1 when there is none yet.
  double position() const;
  // The frame visible at seconds (the last frame at or before that time). The last frame when past the end.
  // A black frame when it cannot decode. Never throws.
  rust::Vec<uint8_t> frame_at(double seconds) noexcept;
  // Same as frame_at but writes directly to out (length out_w*out_h*4). false when the size differs or there is no frame.
  bool frame_into(double seconds, rust::Slice<uint8_t> out) noexcept;

private:
  void release() noexcept;
  void seek(double t);
  bool decode_next(AVFrame *dst);
  double time_of(const AVFrame *f) const;
  bool advance_to(double t);
  void convert();
  const std::vector<uint8_t> *frame(double t) noexcept;

  std::string path_;
  uint32_t out_w_, out_h_;
  AVFormatContext *fmt_ = nullptr;
  AVCodecContext *ctx_ = nullptr;
  AVPacket *pkt_ = nullptr;
  AVFrame *cur_ = nullptr;
  AVFrame *next_ = nullptr;
  SwsContext *sws_ = nullptr;
  int stream_ = -1;
  double tb_ = 0.0;
  int64_t start_pts_ = 0;
  double duration_ = 0.0;
  bool positioned_ = false;
  bool eof_sent_ = false;
  bool have_cur_ = false;
  bool have_next_ = false;
  double cur_t_ = -1.0;
  double next_t_ = 0.0;
  bool rgba_valid_ = false;
  std::vector<uint8_t> rgba_;
  std::vector<uint8_t> scaled_;
};

std::unique_ptr<Decoder> new_decoder(rust::Str path, uint32_t w, uint32_t h);

}
