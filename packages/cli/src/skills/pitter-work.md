# Pitter work

This guide says how to do one piece of engineering work: an investigation, a bug fix, a feature, a refactoring or a performance improvement. Use it for your own work and for a task that another agent gave you. It has no commands. To hand work to another agent, load the `pitter-team` guide with `pitter skills get pitter-team`.

The user's request, the repository's instructions and the limits of your task come first. This guide never gives you permission to push, merge, deploy, delete or change the scope.

## Before you start

1. Write the goal in one sentence: the result that the user wants, and how you will see that it is reached. Do not ask again for a decision or a permission that you already have.
2. Choose one work type from the table below and follow its steps.
3. Skip the steps for work that you can check at once, such as a wording change or a one-line fix. Do it, check the result and report.

## Choose the work type

| Type | Choose it when | Evidence you must show |
| --- | --- | --- |
| Investigation | You find a cause, a structure or the options, and change no code | Code locations and sources, and what you could not confirm |
| Bug fix | The actual behavior differs from the intended behavior | The failure before the fix and the pass after it |
| Feature | You add a behavior or change an intended one | The behavior that you observed where it really runs |
| Refactoring | The structure changes and the behavior does not | The behavior that you pinned before the change, compared with the result after it |
| Performance | You improve a number such as time, memory or cost | The baseline, the value after the change, the spread of the runs and the bottleneck |

- If two types mix, split the work. A bug that you find during a refactoring is a separate unit. If you do not know the cause of a bug, investigate first.
- Evidence comes from something that you ran or read yourself. A build that passes, a summary from another agent and an old output are not evidence.
- If you cannot make the evidence, say why and what you checked in its place. A check in a different environment or with an unclear result is not a pass.

## Investigation

Read only. The result is an explanation or a recommendation with its sources.

1. Write the question in one sentence. If its premise is wrong, say that first.
2. Follow the code path that the question is about. For "why is it like this", read the Git history and the issues.
3. Run what you can run without changing the worktree. Keep scripts in the temporary folder of the operating system.
4. For a problem in a running process, get a real signal first, such as a profile, a heap or a log. Then connect it to the code.
5. Separate what you confirmed, what you assume and what you could not confirm. For a choice, give a comparison table and a recommendation. If the best answer is to do nothing, say so.

If a change is needed, report the result. The change is a new unit of another type.

## Bug fix

Every line that you change needs evidence from a run. A change that "might help" is a hypothesis. Leave it out.

1. Reproduce the bug yourself, in the same environment as the user. If it does not appear, narrow the conditions or add logging. Ask someone else to reproduce it only when you cannot reach that environment, and say why.
2. Narrow the cause. List the possible causes and first do the check that removes the most of them. Read unclear state from a log, do not guess it. Revert the edits that a disproved hypothesis made.
3. Confirm the cause with a run before you fix it: show how the cause makes the symptom. A guard, a retry or a swallowed error is a fix only when that state can happen in normal use.
4. Make the check fail first. When a cheap test exists, write the regression test and see it fail for the right reason. When it needs heavy setup or fragile mocks, use a script or the reproduction command.
5. Make the smallest fix that the evidence allows. Look for the same defect in other places. If the fix leaves your scope, tell the one who gave you the work.
6. Reproduce again in the same environment. The first reproduction must pass now. Unit tests alone do not show that the bug is gone. If you changed a web screen, check it with `pitter skills get pitter-design`.
7. Keep the order: commit the failing test before the fix when the repository allows it. Otherwise make one commit and put the failing output in the report.

When two fixes with the same premise have failed, do not write a third. Write the premise in one sentence and first make the observation that would differ if it were wrong.

Report: the symptom, the root cause, the fix, and the reproduction output before and after.

## Feature

1. Follow the code that the feature touches and the patterns that exist there. For each acceptance criterion, decide how you will check it.
2. Decide the data before the logic: the main types, the state changes and the module borders. If the design crosses several modules, show it to the one who owns the work before you build it.
3. When the options differ and a run can decide, build throwaway prototypes in the temporary folder and compare them. A question about product direction or taste goes to the user, through the one who gave you the work.
4. Decide whether to split: what must end first, which parts are independent, and which files or state they share. One feature has one owner. Parts that share a file or state run one after another.
5. Remove what is not needed first. Then build in small units, and make the check of one unit pass before you start the next.
6. Use the feature in the real screen, command or API. Check the normal path, the limits and the failure path. If you changed a web screen, check it with `pitter skills get pitter-design`.
7. Look for what the change could break elsewhere. Go beyond a search for callers: stored formats, API answers, settings and the time at which things run. Prove by a run the one fact that makes the change safe.

Report: what you built, the design that you chose and why, the evidence of the real behavior, and the decisions that remain.

## Refactoring

The structure changes. The behavior does not. A new behavior or a bug fix is a separate unit.

1. Pin the behavior before you move anything, with a characterization test, a snapshot or a script that compares before and after. A type check and a lint do not pin behavior.
2. Name the target: the modules, types and calls that you would build today. The new structure must remove branches or invalid states, not add layers. Leave code that is already clear.
3. Subtract first: dead code, wrappers with one caller, and repeated validation.
4. Move in small steps and keep the pinned check passing at each step. For an internal API, move every caller and delete the old API in the same work. For a public API, follow the compatibility rules of the repository. After a rename, also search strings and documents.
5. Prove that the behavior is the same: compare the outputs before and after, or replay a recorded baseline against the new code.
6. Decide whether it is worth keeping. If a reader has no fewer layers to follow or states to remember, revert it.

Report: the structure that changed, the behavior that you pinned, the comparison, what became simpler, and what you reverted.

## Performance

Every fix is tied to a measurement. Do not report a bottleneck that you only read in the code as if you had measured it.

1. Write the rule of decision first: the metric, the target, the result that would change the decision, and the spread that you accept.
2. Measure the baseline: run the code before the change several times in the same environment. Keep the number of runs and the spread.
3. Find the bottleneck with a profile or with instrumentation: the resource or code path that limits the result.
4. Try the cheapest idea first, in this order: do not do it, do it once, do it less, do it later, do it when nobody waits, do it concurrently, do it cheaper. Stop when you reach the target.
5. Change one thing at a time and measure again. If the effect is smaller than the spread, revert it.
6. Doubt the number. Look for other reasons why it looks good: errors, skipped work, a cache, or code that did not run. Check that the behavior is still the same.

Report: the baseline, the value after the change, the difference, the runs and the spread, the bottleneck, and where the measurement data is.

## Compare with the goal

Long work drifts. Read the goal, the acceptance criteria and the limits again, and compare them with your diff, at these times:

- before you hand a part to another agent
- after you take in the result of another agent
- after your context was compacted, or after you continue work that had stopped
- after the scope changed
- before you say that the work is finished

Revert a change that no criterion needs. If you think that a criterion should change, keep it until the user decides.

## Say that it is finished

- Check the final state, after the last edit. If you edited after a check, run that check again.
- Run the checks that the repository requires before a commit.
- Report the evidence of the work type, the checks that you ran with their results, and the checks that you could not run.
- State the result first, then the evidence. Mark each claim as measured, read in the code, or assumed.

## When another agent gave you the task

- The message that gave you the task states your scope. Stay in it. If the work needs more, report that, and do not widen the scope yourself.
- Ask only for what changes the result: the goal, a target outside the worktree, or a permission. Go on with the work that does not depend on the answer. Your question goes to the agent that gave you the task, not to the user.
- Do not open a dialog that asks the user to choose.
- Your last answer is delivered as it is, and the news carries only its first 8000 characters. Keep it short. Put long logs in a file in the worktree and give the path.
- Mark the task as finished only when the evidence of the work type exists. Otherwise mark it as not finished and say what remains.

## Principles

Read the ones that your decision depends on. In the report, name only a principle that changed a decision, with that decision. If they conflict, the order is the user's request, the repository's instructions, and the rules about approval.

Core

- **Laziness Protocol.** Choose the smallest change that solves the problem, and prefer deletion. Do not make the same decision in several places.
- **Foundational Thinking.** Decide the main types and data structures before the logic. Put what every later step needs at the front.
- **Redesign from First Principles.** Do not bolt a new requirement on. Think of the design that you would have built if you had known it from the start, then deliver it in parts.
- **Attack the Premise.** When two fixes with one premise have failed, write the premise down and test it directly.
- **Subtract Before You Add.** Remove what is not needed, then build on the simpler base. Add no code for a case that you only imagine.
- **Minimize Reader Load.** Reduce layers that only pass things on, and state that many parts share. "Where does this value come from" must have a quick answer.
- **Outcome-Oriented Execution.** In a planned change-over, do not build compatibility code that you will throw away. Say in advance what breaks for a while, and check the whole at the end.
- **Experience First.** When the user's experience and your convenience conflict, the user wins. A colleague who calls your API is a user too. Build less and finish it well.
- **Exhaust the Design Space.** For an interaction or a structure without precedent, make two or three sketches and compare them before you decide.
- **Build the Lever.** Do a repeated change or check that is not simple with a small script that can run again.

Structure

- **Model the Domain.** Express the domain as a state machine, a type or a table, not as scattered conditions and booleans. Do not force this on code that is already clear.
- **Boundary Discipline.** Validate outside input where it comes in, and trust the types inside. Keep business logic apart from the framework.
- **Type System Discipline.** Give values with different meanings different types. Parse outside data before you use it. If a schema exists, derive the types from it.
- **Make Operations Idempotent.** Running twice, or stopping in the middle, must reach the same state. Leftover locks and temporary files must be recognizable.
- **Migrate Callers Then Delete Legacy APIs.** For an internal API without outside users, finish the change-over in one piece of work.
- **Separate Before Serializing Shared State.** Give each concurrent writer its own target first. Put writers in a queue only when the target must be one.

Verification

- **Prove It Works.** Run the feature and read the real values. A compile that passes, a self-report and a cached output are not evidence. If it passes too easily, doubt the way you observed it.
- **Fix Root Causes.** Fix the place where the system first went wrong, not the place where the symptom shows.
- **Sequence Work into Verifiable Units.** Make the check of each unit pass before the next unit, and commit so that the order is itself evidence.
- **Test Behavior, Not Implementation.** Keep tests that fail when the behavior breaks and pass when only the inside changes. Take the expected values from the requirement.
- **Explain the Number.** Find what limits the result, and make sure that you did not measure something else. Keep the number of runs and the spread.

Delegation and improvement

- **Guard the Context Window.** Read large output in a reduced form, or give it to a read-only subagent. Keep the conclusion and the location in the main conversation.
- **Never Block on the Human.** Inside your scope, go on with work that you can undo, then report the result and the reason. This does not apply to a merge, anything sent outside, a deletion or a change of scope.
- **Encode Lessons in Structure.** When you write the same instruction a second time, make it a lint, a check or a script.
