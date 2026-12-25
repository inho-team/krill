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

// 한 스레드에서 클립 하나를 열고 요청한 시각의 프레임을 불투명 RGBA로 변환한다.
class Decoder {
public:
  // 열기 실패, 영상 스트림 없음, 코덱 없음은 경로를 담은 std::runtime_error로 알린다.
  Decoder(const std::string &path, uint32_t out_w, uint32_t out_h);
  ~Decoder();
  Decoder(const Decoder &) = delete;
  Decoder &operator=(const Decoder &) = delete;

  // 영상 스트림 길이(초)
  double duration() const;
  // 원본 영상 크기(px). fit "contain" 계산에 쓴다.
  uint32_t video_width() const;
  uint32_t video_height() const;
  // 지금 들고 있는 프레임의 시각(초). 아직 없으면 -1.
  double position() const;
  // seconds 시각에 보이는 프레임(그 시각 이하의 마지막 프레임). 끝을 넘으면 마지막 프레임.
  // 디코드할 수 없으면 검정 프레임. 예외를 내지 않는다.
  rust::Vec<uint8_t> frame_at(double seconds) noexcept;
  // frame_at과 같지만 out(길이 out_w*out_h*4)에 바로 쓴다. 크기가 다르거나 프레임이 없으면 false.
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
