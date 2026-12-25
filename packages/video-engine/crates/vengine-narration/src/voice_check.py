"""Single narrator drift screening, using 30-second windows and the opening minute.

`--seams` compares every line recorded outside the main take (patched in split.json, or absent
from it such as a shorts hook) with the neighbouring lines of the main take. Gemini TTS changes
timbre between runs even with the same model, voice and style, so a spliced line can sound like
another narrator while each 30-second window still passes the drift check.

`--lines` compares every line of one take with the rest of that take, whatever its length or
aspect. Thresholds come from 3,517 lines of 66 recordings (2026-12-21); see README.md.
"""
from concurrent.futures import ThreadPoolExecutor
from enum import StrEnum
import hashlib
import json
import os
import math
from pathlib import Path
from statistics import median
import subprocess
import sys

MODEL = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx'
DIGEST = '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b'

SAMPLE_RATE = 16000

LINE_MIN_SECONDS, LINE_MIN_COUNT = 1.5, 3
LINE_FAIL_SIMILARITY, LINE_PITCH_SIMILARITY, LINE_WARN_SIMILARITY = .55, .62, .65
LINE_FAIL_SEMITONES, LINE_WARN_SEMITONES = 4., 6.
LINE_WEIGHT_SECONDS = 8.
TURN_SIMILARITY, TURN_CONTEXT, TURN_MIN_SECONDS = .70, 6, 8.
PHRASE_PAUSE_SECONDS, PHRASE_SILENCE_DB = .5, -40.
VOICE_WORKERS = 4


# 화자 검사의 판정. SKIP은 비교하지 못했다는 뜻이며 통과가 아니다.
class Verdict(StrEnum):
    PASS = 'PASS'
    WARN = 'WARN'
    FAIL = 'FAIL'
    SKIP = 'SKIP'


# 음높이 pitches와 화자 유사도 similarities에서 발화 일관성을 판단한다.
def judge(pitches, similarities):
    baseline = median(pitches[:2])
    semitones = [12*math.log2(p/baseline) for p in pitches]
    reasons = []
    for i in range(1,len(pitches)):
        if max(similarities[i-1:i+1]) < .52 or similarities[i] < .32:
            reasons.append(f'{i*30}초 화자 유사도 저하')
        if min(semitones[i-1:i+1]) > 3.5 or max(semitones[i-1:i+1]) < -3.5:
            reasons.append(f'{(i-1)*30}초부터 음역 변화')
    if len(pitches)>=4 and sorted(semitones)[-2]-sorted(semitones)[1]>4.5:
        reasons.append('지속 음역 폭 4.5반음 초과')
    return reasons


SEAM_SIMILARITY_Z, SEAM_PITCH_Z = 2.0, 3.0
SEAM_CONTEXT, SEAM_SAMPLES, SEAM_MIN_SAMPLES = 3, 30, 5


# 유사도 similarity와 반음 차이 semitone을 기준 녹음 references와 대조한다.
def seam_judge(similarity, semitone, references):
    """references: [(similarity, semitone)] of main-take windows. Returns (z_sim, z_pitch, reasons)."""
    import numpy as np
    sims = np.array([r[0] for r in references])
    tones = np.array([r[1] for r in references])
    z_sim = float((np.median(sims) - similarity) / max(float(sims.std()), .02))
    z_pitch = float(abs(semitone - np.median(tones)) / max(float(tones.std()), .5))
    reasons = []
    if z_sim >= SEAM_SIMILARITY_Z:
        reasons.append(f'화자 유사도 {similarity:.3f}(원래 녹음 중앙값 {float(np.median(sims)):.3f}, {z_sim:.1f}σ 낮음)')
    if z_pitch >= SEAM_PITCH_Z:
        reasons.append(f'음높이 {semitone:+.1f}반음({z_pitch:.1f}σ 벗어남)')
    return round(z_sim, 2), round(z_pitch, 2), reasons


# 회차 episode의 녹음 폴더 audio_dir에서 only로 지정한 발화 연결부를 검사한다.
def seam_report(audio_dir, episode, only=()):
    """Judge spliced runs against the main take. `only` limits the report to runs holding these ids."""
    import numpy as np
    import parselmouth
    audio_dir = Path(audio_dir)
    lines = json.loads(Path(episode).read_bytes())['lines']
    split_path = audio_dir/'split.json'
    if not split_path.is_file():
        return dict(verdict='PASS', skipped='split.json 없음', runs=[])
    split = json.loads(split_path.read_bytes())
    take = [e['id'] for e in split if not e.get('patched')]
    speaker = {l['id']: l.get('speaker') for l in lines}
    foreign = {l['id'] for l in lines if l['id'] not in take}
    cache, vectors = {}, {}
    extractor = None

    def audio(key):
        if key not in cache:
            path = audio_dir/(key+'.wav')
            if not path.is_file():
                raise ValueError(f'{key}.wav 없음')
            cache[key] = parselmouth.Sound(str(path)).convert_to_mono().resample(16000).values[0]
        return cache[key]

    def features(keys):
        nonlocal extractor
        keys = tuple(keys)
        if keys not in vectors:
            if extractor is None:
                extractor = speaker_model()
            samples = np.concatenate([audio(k) for k in keys])
            stream = extractor.create_stream()
            stream.accept_waveform(16000, samples.astype(np.float32))
            stream.input_finished()
            vector = np.array(extractor.compute(stream))
            pitch = parselmouth.Sound(samples, 16000).to_pitch(
                time_step=.02, pitch_floor=70, pitch_ceiling=340).selected_array['frequency']
            voiced = pitch[pitch > 0]
            if not np.isfinite(vector).all() or np.linalg.norm(vector) < 1e-8 or len(voiced) < 20:
                raise ValueError('화자 특징 추출 실패')
            vectors[keys] = (vector/np.linalg.norm(vector), float(np.median(voiced)))
        return vectors[keys]

    def compare(keys, order):
        """keys against up to SEAM_CONTEXT main-take lines on each side within `order`."""
        index = [order.index(k) for k in keys]
        before = [k for k in reversed(order[:min(index)]) if k not in foreign][:SEAM_CONTEXT]
        after = [k for k in order[max(index)+1:] if k not in foreign][:SEAM_CONTEXT]
        context = list(reversed(before)) + after
        if not context:
            return None
        (v, p), (w, q) = features(keys), features(context)
        return float(v @ w), 12*math.log2(p/q)

    def seconds(keys):
        return sum(len(audio(k)) for k in keys)/16000

    runs = []
    for who in dict.fromkeys(speaker.values()):
        order = [l['id'] for l in lines if l.get('speaker') == who]
        pool = take if set(speaker.values()) == {None} else [k for k in take if speaker.get(k) == who]
        i = 0
        while i < len(order):
            if order[i] not in foreign:
                i += 1
                continue
            j = i
            while j+1 < len(order) and order[j+1] in foreign:
                j += 1
            keys = order[i:j+1]
            i = j+1
            if only and not set(only) & set(keys):
                continue
            run = dict(lines=keys, seconds=round(seconds(keys), 2))
            measured = compare(keys, order)
            if measured is None:
                run.update(verdict='FAIL', issues=['비교할 원래 녹음 문장이 없음'])
                runs.append(run)
                continue
            length, references = run['seconds'], []
            for low, high in ((.85, 1.5), (.6, 2.5)):
                windows = []
                for a in range(len(pool)):
                    b = a
                    while seconds(pool[a:b+1]) < length*low and b+1 < len(pool):
                        b += 1
                    if low*length <= seconds(pool[a:b+1]) <= high*length:
                        windows.append(pool[a:b+1])
                if len(windows) >= SEAM_MIN_SAMPLES:
                    break
            if len(windows) > SEAM_SAMPLES:
                windows = [windows[int(k)] for k in np.linspace(0, len(windows)-1, SEAM_SAMPLES)]
            references = [r for r in (compare(w, pool) for w in windows) if r is not None]
            if len(references) < SEAM_MIN_SAMPLES:
                run.update(verdict='FAIL', issues=[f'비교할 원래 녹음 구간 부족({len(references)}개)'])
                runs.append(run)
                continue
            z_sim, z_pitch, reasons = seam_judge(*measured, references)
            run.update(similarity=round(measured[0], 3), semitone=round(measured[1], 2),
                       z_similarity=z_sim, z_pitch=z_pitch, references=len(references),
                       verdict='FAIL' if reasons else 'PASS', issues=reasons)
            runs.append(run)
    failed = [r for r in runs if r['verdict'] == 'FAIL']
    return dict(verdict='FAIL' if failed else 'PASS', runs=runs,
                issues=[f"{'·'.join(r['lines'])}: {', '.join(r['issues'])}" for r in failed])


# 캐시의 화자 모델이 검증된 파일인지 확인한 뒤 음성 특징 추출기를 연다.
def speaker_model():
    import sherpa_onnx
    model = Path(os.getenv("VENGINE_CACHE_DIR") or Path.home() / ".cache/video-engine") / MODEL
    if hashlib.sha256(model.read_bytes()).hexdigest()!=DIGEST:
        raise ValueError('화자 모델 체크섬 오류')
    return sherpa_onnx.SpeakerEmbeddingExtractor(
        sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(model), num_threads=2))


# 화자 벡터 목록 vectors에서 전체 및 인접 구간의 음색 변화를 계산한다.
def stability(vectors):
    """How steady one take is: the worst 30-second window against the take's own average voice,
    and the largest change between neighbouring windows (forum reports put drift steps ~2 min apart)."""
    import numpy as np
    centre = np.mean(vectors, axis=0)
    centre = centre/np.linalg.norm(centre)
    worst = min(float(v@centre) for v in vectors)
    jump = max((1-float(a@b) for a, b in zip(vectors, vectors[1:])), default=0.)
    return dict(worst=round(worst, 3), jump=round(jump, 3))


# 파일 path의 검토 기록이 현재 내용 해시 digest와 일치하는지 확인한다.
def review_status(path, digest):
    """Status of the gemini-audio review written next to the take, only when it is for these bytes."""
    record = Path(str(path)+'.review.json')
    if not record.is_file():
        return None
    data = json.loads(record.read_bytes())
    return data.get('status') if data.get('wav_sha256') == digest else 'stale'


# 녹음 후보 take를 비교하기 위한 정렬 키를 만든다.
def rank_key(take):
    """Drift PASS first, then a passed listening review, then the steadiest voice."""
    review = {'pass': 0, None: 1}.get(take.get('review'), 2)
    worst = take.get('stability', {}).get('worst', 0.)
    jump = take.get('stability', {}).get('jump', 1.)
    return ({'PASS': 0, 'SKIP': 1}.get(take['verdict'], 2), review, -worst, jump)


# 경로 목록 paths에서 사용할 녹음 후보를 고른다.
def pick(paths):
    takes = []
    for path in paths:
        path = Path(path)
        with path.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        audio = decode(path)
        try:
            report = take_report(audio)
        except ValueError as err:
            report = dict(verdict='FAIL', issues=[str(err)])
        report.update(path=str(path), sha256=digest, review=review_status(path, digest))
        takes.append(report)
    takes.sort(key=rank_key)
    best = next((t['path'] for t in takes if t['verdict'] != Verdict.FAIL), None)
    return dict(verdict='PASS' if best else 'FAIL', best=best, ranking=takes)


# 측정값 lines의 길이를 가중치로 삼아 평균 목소리의 단위 벡터를 구한다.
def mean_voice(lines):
    import numpy as np
    total = sum(min(line['seconds'], LINE_WEIGHT_SECONDS)*np.asarray(line['vector']) for line in lines)
    return total/max(float(np.linalg.norm(total)), 1e-9)


# 문장 line이 나머지 문장 others의 목소리와 얼마나 다른지 유사도와 반음 차이로 판정한다.
def judge_line(line, others):
    import numpy as np
    similarity = float(np.asarray(line['vector'])@mean_voice(others))
    semitone = 12*math.log2(line['pitch']/median(other['pitch'] for other in others))
    if similarity < LINE_FAIL_SIMILARITY or (
            similarity < LINE_PITCH_SIMILARITY and abs(semitone) >= LINE_FAIL_SEMITONES):
        verdict = Verdict.FAIL
    elif similarity < LINE_WARN_SIMILARITY or abs(semitone) >= LINE_WARN_SEMITONES:
        verdict = Verdict.WARN
    else:
        verdict = Verdict.PASS
    return dict(id=line['id'], seconds=round(line['seconds'], 2), similarity=round(similarity, 3),
                semitone=round(semitone, 1), verdict=verdict)


# 문장 목록 lines에서 앞뒤 목소리가 가장 크게 갈리는 경계와 그 유사도를 찾는다. 비교할 길이가 모자라면 None이다.
def voice_turn(lines):
    turns = []
    for index in range(1, len(lines)):
        before, after = lines[max(0, index-TURN_CONTEXT):index], lines[index:index+TURN_CONTEXT]
        if min(sum(line['seconds'] for line in side) for side in (before, after)) >= TURN_MIN_SECONDS:
            turns.append((float(mean_voice(before)@mean_voice(after)), lines[index]['id']))
    return min(turns, default=None)


# 비교 결과 results 가운데 판정이 verdict인 문장을 사람이 읽을 문구로 바꾼다.
def voice_notes(results, verdict):
    return [f"{r['id']}: 나머지 문장과 화자 유사도 {r['similarity']:.3f}, 음높이 {r['semitone']:+.1f}반음"
            for r in results if r['verdict'] == verdict]


# 한 녹음의 문장별 측정값 lines(id, seconds, pitch, vector)에서 다른 사람처럼 들리는 문장과 전환을 찾는다.
def line_judge(lines):
    import numpy as np
    measured = [line for line in lines if line['seconds'] >= LINE_MIN_SECONDS]
    unchecked = [line['id'] for line in lines if line['seconds'] < LINE_MIN_SECONDS]
    if len(measured) < LINE_MIN_COUNT:
        return dict(verdict=Verdict.SKIP, skipped=f'비교할 문장이 {len(measured)}개뿐임', lines=[], issues=[],
                    warnings=[], unchecked=unchecked)
    results = [judge_line(line, [other for other in measured if other is not line]) for line in measured]
    issues, turn = voice_notes(results, Verdict.FAIL), voice_turn(measured)
    if turn and turn[0] < TURN_SIMILARITY:
        issues.append(f'{turn[1]}부터 목소리가 바뀜(앞뒤 유사도 {turn[0]:.3f})')
    return dict(verdict=Verdict.FAIL if issues else Verdict.PASS, lines=results, issues=issues,
                warnings=voice_notes(results, Verdict.WARN), unchecked=unchecked,
                stability=stability([np.asarray(line['vector']) for line in measured]))


# 16kHz 음성 samples를 0.5초 이상 쉬는 곳에서 나눠 (시작, 끝) 샘플 번호를 돌려준다.
def phrases(samples):
    import numpy as np
    frame = SAMPLE_RATE//100
    count = len(samples)//frame
    levels = np.sqrt(np.mean(np.square(np.asarray(samples[:count*frame], dtype=float).reshape(count, frame)), axis=1))
    voiced = np.flatnonzero(levels >= 10**(PHRASE_SILENCE_DB/20))
    if not len(voiced):
        return []
    breaks = np.flatnonzero(np.diff(voiced) > PHRASE_PAUSE_SECONDS*100)
    starts, ends = np.r_[voiced[0], voiced[breaks+1]], np.r_[voiced[breaks], voiced[-1]]
    return [(int(start)*frame, (int(end)+1)*frame) for start, end in zip(starts, ends)]


# 이름 id와 16kHz 음성 samples의 화자 벡터와 음높이를 특징 추출기 extractor로 잰다.
def line_features(extractor, id, samples):
    import numpy as np
    import parselmouth
    seconds = len(samples)/SAMPLE_RATE
    if seconds < LINE_MIN_SECONDS:
        return dict(id=id, seconds=seconds)
    stream = extractor.create_stream()
    stream.accept_waveform(SAMPLE_RATE, samples)
    stream.input_finished()
    vector = np.array(extractor.compute(stream))
    pitch = parselmouth.Sound(samples.astype(np.float64), SAMPLE_RATE).to_pitch(
        time_step=.02, pitch_floor=70, pitch_ceiling=340).selected_array['frequency']
    voiced = pitch[pitch > 0]
    if not np.isfinite(vector).all() or np.linalg.norm(vector) < 1e-8 or len(voiced) < 20:
        raise ValueError(f'{id}: 화자 특징 추출 실패')
    return dict(id=id, seconds=seconds, vector=vector/np.linalg.norm(vector), pitch=float(np.median(voiced)))


# (이름, 음성을 돌려주는 함수) 목록 sources를 나눠 재고 입력 순서대로 측정값을 돌려준다.
def measure_lines(sources):
    extractor = speaker_model()
    with ThreadPoolExecutor(VOICE_WORKERS) as workers:
        return list(workers.map(lambda source: line_features(extractor, source[0], source[1]()), sources))


# 회차 episode의 녹음 폴더 audio_dir에서 한 번에 합성한 문장끼리 화자별로 비교한다.
def line_report(audio_dir, episode):
    audio_dir = Path(audio_dir)
    split_path = audio_dir/'split.json'
    empty = dict(lines=[], issues=[], warnings=[], unchecked=[])
    if not split_path.is_file():
        return dict(empty, verdict=Verdict.SKIP, skipped='split.json 없음')
    speakers = {line['id']: line.get('speaker') for line in json.loads(Path(episode).read_bytes())['lines']}
    take = [entry['id'] for entry in json.loads(split_path.read_bytes())
            if not entry.get('patched') and entry['id'] in speakers]
    missing = [id for id in take if not (audio_dir/f'{id}.wav').is_file()]
    if missing:
        raise ValueError(f"{', '.join(missing)}.wav 없음")
    measured = measure_lines([(id, lambda id=id: decode(audio_dir/f'{id}.wav')) for id in take])
    groups = [line_judge([line for line in measured if speakers[line['id']] == speaker])
              for speaker in dict.fromkeys(speakers[id] for id in take)]
    verdicts = {group['verdict'] for group in groups}
    verdict = next((v for v in (Verdict.FAIL, Verdict.SKIP) if v in verdicts), Verdict.PASS if groups else Verdict.SKIP)
    report = {key: [item for group in groups for item in group[key]] for key in empty}
    skipped = '; '.join(group['skipped'] for group in groups if 'skipped' in group)
    return dict(report, verdict=verdict, **({'skipped': skipped or '한 번에 합성한 문장 없음'} if verdict == Verdict.SKIP else {}))


# 분할하지 않은 녹음 samples를 쉼에서 나눠 구간끼리 비교한다. 구간 이름은 시작과 끝 초다.
def phrase_report(samples):
    spans = phrases(samples)
    return line_judge(measure_lines([
        (f'{start/SAMPLE_RATE:.1f}~{end/SAMPLE_RATE:.1f}초', lambda start=start, end=end: samples[start:end])
        for start, end in spans]))


# 분할 전 전체 녹음 samples를 검사한다. 60초 이상이면 30초 단위 장기 변화도 함께 본다.
def take_report(samples):
    seconds = len(samples)/SAMPLE_RATE
    report = phrase_report(samples)
    if seconds < 60:
        return dict(report, seconds=seconds)
    drift = measure(samples)
    failed = Verdict.FAIL in (report['verdict'], drift['verdict'])
    return dict(drift, verdict=Verdict.FAIL if failed else Verdict.PASS, issues=drift['issues']+report['issues'],
                warnings=report['warnings'], lines=report['lines'])


# 경로 path의 음성을 분석용 샘플로 디코딩한다.
def decode(path):
    import numpy as np
    raw = subprocess.check_output(['ffmpeg','-nostdin','-v','error','-xerror','-i',str(path),
                                   '-map','0:a:0','-ac','1','-ar','16000','-f','f32le','-'])
    return np.frombuffer(raw,dtype='<f4')


# 음성 샘플 samples에서 구간별 특징을 측정한다.
def measure(samples):
    import numpy as np
    import parselmouth
    extractor = speaker_model()
    sr = 16000
    step = 30*sr
    pitches, vectors = [], []
    silent = None
    for i in range(0,len(samples),step):
        window = samples[min(i,max(0,len(samples)-15*sr)):i+step]
        pitch = parselmouth.Sound(window,sr).to_pitch(time_step=.02,pitch_floor=70,
                                                       pitch_ceiling=340).selected_array['frequency']
        voiced = pitch[pitch>0]
        if len(voiced)<100:
            if silent is None:
                silent = i
            continue
        if silent is not None:
            raise ValueError(f'{silent//sr}초 유성음 부족')
        pitches.append(round(float(np.median(voiced)),1))
        stream=extractor.create_stream()
        stream.accept_waveform(sr,window)
        stream.input_finished()
        vector=np.array(extractor.compute(stream))
        if not np.isfinite(vector).all() or np.linalg.norm(vector)<1e-8:
            raise ValueError('화자 특징 추출 실패')
        vectors.append(vector/np.linalg.norm(vector))
    if len(vectors)<2:
        raise ValueError('비교 구간 부족')
    ref=vectors[0]
    similarities=[round(float(v@ref),3) for v in vectors]
    reasons=judge(pitches,similarities)
    report = dict(verdict='FAIL' if reasons else 'PASS',seconds=len(samples)/sr,
                  pitch_hz=pitches,cosine=similarities,issues=reasons,
                  stability=stability(vectors))
    if silent is not None:
        report['silent_tail_from'] = silent//sr
    return report


if __name__=='__main__':
    import numpy as np
    if sys.argv[1]=='--pick':
        report=pick(sys.argv[2:])
        print(json.dumps(report,ensure_ascii=False))
        sys.exit(int(report['verdict']=='FAIL'))
    if sys.argv[1]=='--seams':
        report=seam_report(sys.argv[2],sys.argv[3],sys.argv[4:])
        print(json.dumps(report,ensure_ascii=False))
        sys.exit(int(report['verdict']=='FAIL'))
    if sys.argv[1]=='--lines':
        report=line_report(sys.argv[2],sys.argv[3])
        print(json.dumps(report,ensure_ascii=False))
        sys.exit(int(report['verdict']==Verdict.FAIL))
    src=Path(sys.argv[1])
    if src.is_dir():
        import parselmouth
        lines=json.loads(Path(sys.argv[2]).read_bytes())['lines']
        audio=np.concatenate([parselmouth.Sound(str(src/(l['id']+'.wav'))).convert_to_mono()
                              .resample(16000).values[0] for l in lines])
    else:
        audio=decode(src)
    if src.is_file() and src.suffix.lower()=='.wav':
        report=take_report(audio)
    elif len(audio)<60*16000:
        report=dict(verdict='PASS',skipped='60초 미만',seconds=len(audio)/16000)
    else:
        report=measure(audio)
    if src.is_file():
        with src.open('rb') as stream:
            report['sha256']=hashlib.file_digest(stream,'sha256').hexdigest()
    print(json.dumps(report,ensure_ascii=False))
    sys.exit(int(report['verdict']=='FAIL'))
