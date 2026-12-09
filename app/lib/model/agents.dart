import 'protocol.dart';

enum AgentGroupKind { pinned, blocked, done, working, idle }

class AgentGroup {
  const AgentGroup(this.kind, this.terms);

  final AgentGroupKind kind;
  final List<TermInfo> terms;
}

List<AgentGroup> groupAgents(Iterable<TermInfo> terms, Set<int> pinned) {
  final groups = <AgentGroupKind, List<TermInfo>>{
    for (final kind in AgentGroupKind.values) kind: [],
  };
  for (final term in terms.where((term) => term.agent != null)) {
    final group = pinned.contains(term.id)
        ? AgentGroupKind.pinned
        : switch (term.status) {
            AgentStatus.blocked => AgentGroupKind.blocked,
            AgentStatus.done => AgentGroupKind.done,
            AgentStatus.working => AgentGroupKind.working,
            AgentStatus.idle || null => AgentGroupKind.idle,
          };
    groups[group]!.add(term);
  }
  return [
    for (final entry in groups.entries)
      if (entry.value.isNotEmpty)
        AgentGroup(
          entry.key,
          List.unmodifiable(entry.value..sort(_mostRecentFirst)),
        ),
  ];
}

int _mostRecentFirst(TermInfo a, TermInfo b) {
  final byTime = (b.statusChangedAt?.microsecondsSinceEpoch ?? 0).compareTo(
    a.statusChangedAt?.microsecondsSinceEpoch ?? 0,
  );
  if (byTime != 0) return byTime;
  final bySequence = b.statusSeq.compareTo(a.statusSeq);
  return bySequence != 0 ? bySequence : a.id.compareTo(b.id);
}
