import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

const items = {
  'I1': '5,000번째 줄 가운데와 빈 문자열에 “한글 입력 테스트”를 정확히 입력해요.',
  'I2': '“한” 조합 중 Backspace를 세 번 누르면 하 → ㅎ → 빈칸이 돼요.',
  'I3': '조합 중 다른 줄을 누르면 원래 자리에 한 번 확정되고 커서가 이동해요.',
  'I4': '조합 중 Enter를 누르면 글자와 줄바꿈이 한 번씩 들어가요.',
  'I5': 'Gboard·Samsung Keyboard 추천 단어가 한 번만 들어가요.',
  'I6': '한글 입력 뒤 영어로 바꿔 “abc”를 입력해도 글자가 손상되지 않아요.',
  'S1': '한글과 영문이 섞인 줄에서 누른 글자 경계로 커서가 이동해요.',
  'S2': '길게 눌러 단어를 선택한 뒤 핸들을 끌면 여러 줄로 선택이 늘어나요. 화면 끝의 자동 스크롤도 확인해요.',
  'S3': '선택 도구 막대의 복사·잘라내기·붙여넣기가 정확해요. 여러 줄도 붙여넣어요.',
  'S4': '키보드를 켠 상태에서 아래쪽 줄을 편집해도 커서가 가려지지 않아요.',
  'X1': '조합 중인 글자에 밑줄이 보여요. 토글을 켠 경우와 끈 경우를 기록해요.',
  'X2': 'Android의 전체 선택으로 문서 전체를 선택해요.',
  'X3': '스페이스 트랙패드·밀기로 최소 현재 줄 안에서 이동하고 내용이 손상되지 않아요.',
  'X4': '조합 중 후보 창과 커서가 편집 위치 가까이에 보여요.',
};

class Checklist extends StatefulWidget {
  const Checklist({super.key});

  @override
  State<Checklist> createState() => _ChecklistState();
}

class _ChecklistState extends State<Checklist> {
  final _device = TextEditingController();
  final _os = TextEditingController();
  final _versions = <String, String>{};
  final _results = <String, Map<String, Map<String, String>>>{};
  String _keyboard = 'Gboard';

  Map<String, String> _item(String id) =>
      _results.putIfAbsent(_keyboard, () => {}).putIfAbsent(id, () => {});

  @override
  void dispose() {
    _device.dispose();
    _os.dispose();
    super.dispose();
  }

  Future<void> _copy() async {
    await Clipboard.setData(
      ClipboardData(
        text: const JsonEncoder.withIndent('  ').convert({
          'device': _device.text,
          'os': _os.text,
          'keyboards': _versions,
          'results': _results,
        }),
      ),
    );
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('체크리스트를 복사했어요')));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('실기 체크리스트'),
      actions: [TextButton(onPressed: _copy, child: const Text('JSON 복사'))],
    ),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        TextField(
          controller: _device,
          decoration: const InputDecoration(labelText: '기기'),
        ),
        TextField(
          controller: _os,
          decoration: const InputDecoration(labelText: 'OS 버전'),
        ),
        DropdownButton<String>(
          value: _keyboard,
          items: const ['Gboard', 'Samsung Keyboard', 'iOS 두벌식']
              .map((name) => DropdownMenuItem(value: name, child: Text(name)))
              .toList(),
          onChanged: (value) => setState(() => _keyboard = value!),
        ),
        TextFormField(
          key: ValueKey(_keyboard),
          decoration: const InputDecoration(labelText: '키보드 버전'),
          initialValue: _versions[_keyboard],
          onChanged: (value) => _versions[_keyboard] = value,
        ),
        for (final entry in items.entries) ...[
          const SizedBox(height: 16),
          Text('${entry.key}  ${entry.value}'),
          Wrap(
            spacing: 8,
            children: [
              for (final (code, label) in [
                ('pass', '통과'),
                ('fail', '실패'),
                ('na', '해당 없음'),
              ])
                ChoiceChip(
                  label: Text(label),
                  selected: _item(entry.key)['result'] == code,
                  onSelected: (_) =>
                      setState(() => _item(entry.key)['result'] = code),
                ),
            ],
          ),
          TextFormField(
            key: ValueKey('$_keyboard-${entry.key}'),
            initialValue: _item(entry.key)['note'],
            decoration: const InputDecoration(labelText: '메모'),
            onChanged: (value) => _item(entry.key)['note'] = value,
          ),
        ],
      ],
    ),
  );
}
