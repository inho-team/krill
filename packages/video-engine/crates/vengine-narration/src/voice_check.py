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


# Verdicts of the speaker check. SKIP means it could not be compared, not that it passed.
class Verdict(StrEnum):
    PASS = 'PASS'
    WARN = 'WARN'
    FAIL = 'FAIL'
    SKIP = 'SKIP'


# Judges speech consistency from pitches and speaker similarities.
def judge(pitches, similarities):
    baseline = median(pitches[:2])
    semitones = [12*math.log2(p/baseline) for p in pitches]
    reasons = []
    for i in range(1,len(pitches)):
        if max(similarities[i-1:i+1]) < .52 or similarities[i] < .32:
            reasons.append(f'speaker similarity drops at {i*30}s')
        if min(semitones[i-1:i+1]) > 3.5 or max(semitones[i-1:i+1]) < -3.5:
            reasons.append(f'pitch range changes from {(i-1)*30}s')
    if len(pitches)>=4 and sorted(semitones)[-2]-sorted(semitones)[1]>4.5:
        reasons.append('sustained pitch range is wider than 4.5 semitones')
    return reasons


SEAM_SIMILARITY_Z, SEAM_PITCH_Z = 2.0, 3.0
SEAM_CONTEXT, SEAM_SAMPLES, SEAM_MIN_SAMPLES = 3, 30, 5


# Compares similarity and the semitone difference with the reference recordings references.
def seam_judge(similarity, semitone, references):
    """references: [(similarity, semitone)] of main-take windows. Returns (z_sim, z_pitch, reasons)."""
    import numpy as np
    sims = np.array([r[0] for r in references])
    tones = np.array([r[1] for r in references])
    z_sim = float((np.median(sims) - similarity) / max(float(sims.std()), .02))
    z_pitch = float(abs(semitone - np.median(tones)) / max(float(tones.std()), .5))
    reasons = []
    if z_sim >= SEAM_SIMILARITY_Z:
        reasons.append(f'speaker similarity {similarity:.3f} (original recording median {float(np.median(sims)):.3f}, {z_sim:.1f}σ lower)')
    if z_pitch >= SEAM_PITCH_Z:
        reasons.append(f'pitch {semitone:+.1f} semitones ({z_pitch:.1f}σ off)')
    return round(z_sim, 2), round(z_pitch, 2), reasons


# Checks the speech joins given in only, in the recording folder audio_dir of episode.
def seam_report(audio_dir, episode, only=()):
    """Judge spliced runs against the main take. `only` limits the report to runs holding these ids."""
    import numpy as np
    import parselmouth
    audio_dir = Path(audio_dir)
    lines = json.loads(Path(episode).read_bytes())['lines']
    split_path = audio_dir/'split.json'
    if not split_path.is_file():
        return dict(verdict='PASS', skipped='no split.json', runs=[])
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
                raise ValueError(f'{key}.wav not found')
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
                raise ValueError('failed to extract speaker features')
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
                run.update(verdict='FAIL', issues=['no original recording sentences to compare'])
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
                run.update(verdict='FAIL', issues=[f'not enough original recording sections to compare ({len(references)})'])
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


# Checks that the cached speaker model is the verified file, then opens the voice feature extractor.
def speaker_model():
    import sherpa_onnx
    model = Path(os.getenv("VENGINE_CACHE_DIR") or Path.home() / ".cache/video-engine") / MODEL
    if hashlib.sha256(model.read_bytes()).hexdigest()!=DIGEST:
        raise ValueError('speaker model checksum mismatch')
    return sherpa_onnx.SpeakerEmbeddingExtractor(
        sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(model), num_threads=2))


# Computes the voice color change overall and between neighboring sections from the speaker vectors.
def stability(vectors):
    """How steady one take is: the worst 30-second window against the take's own average voice,
    and the largest change between neighbouring windows (forum reports put drift steps ~2 min apart)."""
    import numpy as np
    centre = np.mean(vectors, axis=0)
    centre = centre/np.linalg.norm(centre)
    worst = min(float(v@centre) for v in vectors)
    jump = max((1-float(a@b) for a, b in zip(vectors, vectors[1:])), default=0.)
    return dict(worst=round(worst, 3), jump=round(jump, 3))


# Checks that the review record of the file at path matches the current content hash digest.
def review_status(path, digest):
    """Status of the gemini-audio review written next to the take, only when it is for these bytes."""
    record = Path(str(path)+'.review.json')
    if not record.is_file():
        return None
    data = json.loads(record.read_bytes())
    return data.get('status') if data.get('wav_sha256') == digest else 'stale'


# Makes a sort key for comparing recording candidates take.
def rank_key(take):
    """Drift PASS first, then a passed listening review, then the steadiest voice."""
    review = {'pass': 0, None: 1}.get(take.get('review'), 2)
    worst = take.get('stability', {}).get('worst', 0.)
    jump = take.get('stability', {}).get('jump', 1.)
    return ({'PASS': 0, 'SKIP': 1}.get(take['verdict'], 2), review, -worst, jump)


# Picks the recording candidate to use from paths.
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


# Computes the unit vector of the average voice, weighting the measurements lines by length.
def mean_voice(lines):
    import numpy as np
    total = sum(min(line['seconds'], LINE_WEIGHT_SECONDS)*np.asarray(line['vector']) for line in lines)
    return total/max(float(np.linalg.norm(total)), 1e-9)


# Judges how much the sentence line differs from the other sentences others by similarity and semitone difference.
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


# Finds the boundary in lines where the voices before and after differ most, and their similarity. None when there is not enough length to compare.
def voice_turn(lines):
    turns = []
    for index in range(1, len(lines)):
        before, after = lines[max(0, index-TURN_CONTEXT):index], lines[index:index+TURN_CONTEXT]
        if min(sum(line['seconds'] for line in side) for side in (before, after)) >= TURN_MIN_SECONDS:
            turns.append((float(mean_voice(before)@mean_voice(after)), lines[index]['id']))
    return min(turns, default=None)


# Turns the sentences in results whose verdict is verdict into human-readable text.
def voice_notes(results, verdict):
    return [f"{r['id']}: speaker similarity to the other sentences {r['similarity']:.3f}, pitch {r['semitone']:+.1f} semitones"
            for r in results if r['verdict'] == verdict]


# Finds sentences and turns that sound like another person in lines, the per-sentence measurements (id, seconds, pitch, vector) of one recording.
def line_judge(lines):
    import numpy as np
    measured = [line for line in lines if line['seconds'] >= LINE_MIN_SECONDS]
    unchecked = [line['id'] for line in lines if line['seconds'] < LINE_MIN_SECONDS]
    if len(measured) < LINE_MIN_COUNT:
        return dict(verdict=Verdict.SKIP, skipped=f'only {len(measured)} sentences to compare', lines=[], issues=[],
                    warnings=[], unchecked=unchecked)
    results = [judge_line(line, [other for other in measured if other is not line]) for line in measured]
    issues, turn = voice_notes(results, Verdict.FAIL), voice_turn(measured)
    if turn and turn[0] < TURN_SIMILARITY:
        issues.append(f'the voice changes from {turn[1]} (similarity before and after {turn[0]:.3f})')
    return dict(verdict=Verdict.FAIL if issues else Verdict.PASS, lines=results, issues=issues,
                warnings=voice_notes(results, Verdict.WARN), unchecked=unchecked,
                stability=stability([np.asarray(line['vector']) for line in measured]))


# Splits the 16kHz audio samples at pauses of at least 0.5 seconds and returns (start, end) sample numbers.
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


# Measures the speaker vector and pitch of the 16kHz audio samples named id with the feature extractor.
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
        raise ValueError(f'{id}: failed to extract speaker features')
    return dict(id=id, seconds=seconds, vector=vector/np.linalg.norm(vector), pitch=float(np.median(voiced)))


# Measures sources, a list of (name, function returning audio), in parallel and returns the measurements in input order.
def measure_lines(sources):
    extractor = speaker_model()
    with ThreadPoolExecutor(VOICE_WORKERS) as workers:
        return list(workers.map(lambda source: line_features(extractor, source[0], source[1]()), sources))


# Compares sentences synthesized in one go with each other, per speaker, in the recording folder audio_dir of episode.
def line_report(audio_dir, episode):
    audio_dir = Path(audio_dir)
    split_path = audio_dir/'split.json'
    empty = dict(lines=[], issues=[], warnings=[], unchecked=[])
    if not split_path.is_file():
        return dict(empty, verdict=Verdict.SKIP, skipped='no split.json')
    speakers = {line['id']: line.get('speaker') for line in json.loads(Path(episode).read_bytes())['lines']}
    take = [entry['id'] for entry in json.loads(split_path.read_bytes())
            if not entry.get('patched') and entry['id'] in speakers]
    missing = [id for id in take if not (audio_dir/f'{id}.wav').is_file()]
    if missing:
        raise ValueError(f"{', '.join(missing)}.wav not found")
    measured = measure_lines([(id, lambda id=id: decode(audio_dir/f'{id}.wav')) for id in take])
    groups = [line_judge([line for line in measured if speakers[line['id']] == speaker])
              for speaker in dict.fromkeys(speakers[id] for id in take)]
    verdicts = {group['verdict'] for group in groups}
    verdict = next((v for v in (Verdict.FAIL, Verdict.SKIP) if v in verdicts), Verdict.PASS if groups else Verdict.SKIP)
    report = {key: [item for group in groups for item in group[key]] for key in empty}
    skipped = '; '.join(group['skipped'] for group in groups if 'skipped' in group)
    return dict(report, verdict=verdict, **({'skipped': skipped or 'no sentences synthesized in one go'} if verdict == Verdict.SKIP else {}))


# Splits an unsplit recording samples at its pauses and compares the sections. A section is named by its start and end seconds.
def phrase_report(samples):
    spans = phrases(samples)
    return line_judge(measure_lines([
        (f'{start/SAMPLE_RATE:.1f}–{end/SAMPLE_RATE:.1f}s', lambda start=start, end=end: samples[start:end])
        for start, end in spans]))


# Checks the whole recording samples before it is split. From 60 seconds on, it also looks at long-term changes in 30-second steps.
def take_report(samples):
    seconds = len(samples)/SAMPLE_RATE
    report = phrase_report(samples)
    if seconds < 60:
        return dict(report, seconds=seconds)
    drift = measure(samples)
    failed = Verdict.FAIL in (report['verdict'], drift['verdict'])
    return dict(drift, verdict=Verdict.FAIL if failed else Verdict.PASS, issues=drift['issues']+report['issues'],
                warnings=report['warnings'], lines=report['lines'])


# Decodes the audio at path into samples for analysis.
def decode(path):
    import numpy as np
    raw = subprocess.check_output(['ffmpeg','-nostdin','-v','error','-xerror','-i',str(path),
                                   '-map','0:a:0','-ac','1','-ar','16000','-f','f32le','-'])
    return np.frombuffer(raw,dtype='<f4')


# Measures the features of each section of the audio samples.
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
            raise ValueError(f'not enough voiced sound at {silent//sr}s')
        pitches.append(round(float(np.median(voiced)),1))
        stream=extractor.create_stream()
        stream.accept_waveform(sr,window)
        stream.input_finished()
        vector=np.array(extractor.compute(stream))
        if not np.isfinite(vector).all() or np.linalg.norm(vector)<1e-8:
            raise ValueError('failed to extract speaker features')
        vectors.append(vector/np.linalg.norm(vector))
    if len(vectors)<2:
        raise ValueError('not enough sections to compare')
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
        report=dict(verdict='PASS',skipped='shorter than 60 seconds',seconds=len(audio)/16000)
    else:
        report=measure(audio)
    if src.is_file():
        with src.open('rb') as stream:
            report['sha256']=hashlib.file_digest(stream,'sha256').hexdigest()
    print(json.dumps(report,ensure_ascii=False))
    sys.exit(int(report['verdict']=='FAIL'))
