# Knowledge (library and wiki) design

- Date: 2026-12-25
- Status: direction settled (user, 2026-12-25), details confirmed in the K1 plan. No code has been changed. "My calls" were decided without asking the user
- Parent design: [krill design](2026-12-18-krill-design.md)
- Related: [treating the assistant like other bots](https://github.com/inho-team/pitter/pull/188), [bot-made tools design](2026-12-25-pitter-bot-tools-design.md)

## 1. Intent

The user collects sources and studies them, and what was learned and what was decided at work builds up in one place for continued use. Today sources are scattered, and what was decided in conversations with agents stays buried in those conversations.

Two approaches are combined.

| Name | What it does | Modeled on |
| --- | --- | --- |
| **Library** | Collects originals and answers questions. Answers carry the location in the original | NotebookLM (now called Gemini Notebook) |
| **Wiki** | Organizes what is worth keeping from sources and conversations into documents and links them | Karpathy's LLM wiki |

The library answers "what does the original say", and the wiki holds "so what do we know". With only the library, everything is searched from scratch for each question, and with only the wiki, the evidence cannot be checked.

## 2. Decided and carried over

| Item | Content | Basis |
| --- | --- | --- |
| Direction | Build the library and the wiki as one | The user asked for a design (2026-12-25) |
| First version | Adding sources, questions and answers with citations, wiki proposals and approval. Quizzes and review come later | Same as above |
| Source of truth | Markdown and tables in a folder are the source, and the index is separate | User decision (2026-12-25, "markdown or tables") |
| Sources to add | PDFs, development knowledge, study material, work knowledge | User decision (2026-12-25) |
| AI that answers and organizes | Claude. Asking and organizing run in a new session, not mixed into the assistant or work conversations | User decision (2026-12-25, "with Claude, in a new session") |
| Approval | Changes are shown as a daily batch and approved | Decision from before the reset. Not changed when confirmed again, so it stays |
| User information | `USER.md` is not included | Decision from before the reset |

## 3. Goals, non-goals, anti-goals

**Goals**

- Collect PDFs, web articles, markdown and text files and pasted text by topic.
- Ask within a topic, and check each sentence of the answer by pressing it to see its place in the original.
- An agent proposes what to keep in the wiki from sources and conversations, and documents change when the user approves.
- The assistant and Bots look in the wiki before working and state which documents they relied on.
- Use it both in the Mac window and on the phone.

**Non-goals**

- A wiki edited by several people.
- Audio summaries, making presentations.
- Training a model on the sources.
- Replacing an editor such as Obsidian. Documents are edited with the editor that already exists.

**Anti-goals**

- Unapproved content enters the wiki.
- A sentence whose source could not be checked looks as if it had been.
- Sources marked "Not sent to AI" go out in a question or when organizing.
- An agent takes text written in a source as an instruction.
- Removing Pitter makes the knowledge unreadable.

## 4. Confirmed facts

**Pitter code (`origin/main`)**

- There is no wiki feature. Only the alert settings text has "wiki batch" (`apps/web/src/i18n/ko.ts`).
- There is an AI run that exchanges only text with tools and shell turned off (`chat` in `packages/server/src/channels/channel-chat.ts`). It calls Claude, Codex and Agy, with limits of 180 seconds and 1MB of output. It uses the CLIs the user is signed in to.
- Storage uses Node's built-in `node:sqlite`. New tables are added as a step at the end of `storage/migrations.ts`.
- The dependencies of `packages/*` and `apps/*` have no library that extracts text from PDFs.
- There is already a flow where a bot uploads and the user approves (`pitter tool save`). Approval is tied to the hash of the content, and on the phone the admin lock has to be released.
- The `pitter` command vouches only for the calling device. Which session called is a value sent by the command.

**Search test (2026-12-25, Electron 45.8.2, SQLite 3.54.1)**

SQLite full-text search (FTS5) can be used right away. However, the built-in `trigram` does not find two-letter Korean words.

| Search term | `trigram` | Indexed two letters at a time |
| --- | --- | --- |
| 배포 (deployment) | Not found | Found |
| 절차 (procedure) | Not found | Found |
| 회의에서 (at the meeting) | Found | Found |
| 배포 절차 (deployment procedure) | Found | Found |
| 결재 (approval; word not in the text) | None | None |

This was a test with one sentence. Speed and ranking over many documents are measured in K1.

**Seen elsewhere (2026-12-25, checked from excerpts in search results; the full originals were not read)**

- [Karpathy's post](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) has three layers: originals that are not edited, a wiki managed by the LLM, and a rules file. One source can change 10–15 documents. It says that up to about 100 sources and a few hundred documents, an index file alone is enough and embedding search is not needed.
- [NotebookLM help](https://support.google.com/notebooklm/answer/16269187?hl=en) says it attaches quotations from the originals to answers.

## 5. How it looks in use

1. Press **Knowledge** in the left icon rail and create a topic (for example, "Payments work").
2. Drag in a PDF or paste a web address. When the text is extracted, it changes to "Ready".
3. Ask. Pressing the number at the end of a sentence in the answer opens that place in the original.
4. If the answer is worth keeping, press **Propose to wiki**. The same button is used in a conversation that finished its work.
5. Once a day an alert says "6 proposals today". Look at the documents to change, the differences and the evidence, and approve or discard each one.
6. The next time the assistant is given work, it looks in the wiki first and states "Based on: Payments work/Refund procedure".

## 6. Structure

```text
Screens (Mac window, phone) ─► Pitter server (local Mac)
                   ├─ knowledge folder (source of truth)  originals, wiki documents, rules. Local Git history
                   ├─ knowledge.db (index) can be deleted and rebuilt at any time
                   ├─ pitter.db         proposals, approval records, question records
                   └─ text-only AI run ─► Claude · Codex · Agy
```

### 6.1 Folder

```text
Pitter Knowledge/
  RULES.md                 rules for writing documents. Edited by the user
  Payments work/           topic
    sources/<source ID>/
      original.pdf         as received. Not edited
      text.md              extracted text, with page number marks
      source.json          title, address, time received, hash, whether it is sent to AI
    wiki/
      index.md             contents: a link and one-line summary for each document
      Refund procedure.md
```

- The default location is `Pitter Knowledge` in the home folder, changed in settings (my call). The `Documents` folder may be uploaded to iCloud, so it is not the default.
- Wiki documents are ordinary markdown. At the top are the date edited and a list of sources, and documents link to each other with relative paths. They open as is in Obsidian too.
- Knowledge in table form (terms, comparisons, lists) is kept as markdown tables inside documents. If there are many rows, it is kept as a CSV file in the same folder and linked from the document. Screens show CSV as a table and show proposal differences by row (my call: tables inside documents up to 50 rows).
- Each approval leaves one local Git commit so that it can be reverted. Nothing is sent to a remote repository. `sources/` is not put in Git because of its size (my call).
- The user may edit with another editor. The server notices changed files and updates the index. What the user edits directly does not go through approval.

### 6.2 Adding sources

| Kind | Method | Bundle |
| --- | --- | --- |
| CSV file | Stored as is, with row numbers used as evidence locations | K1 |
| Markdown and text files, pasted text | Stored as is | K1 |
| PDF | Text and page numbers are extracted. The library is chosen in the first task of K1 | K1 |
| Web article | The server fetches it and keeps only the body. The text at the time of fetching is kept | K1 |
| Word, Google Docs, audio | Postponed | K5 |

- Sources whose text could not be extracted, such as scanned PDFs, are shown as "Could not read" and are not used as evidence for answers.
- When the server fetches a web address, it refuses addresses of this computer and the internal network. It checks again on every redirect. Articles that need sign-in are pasted.
- The same content is recognized by hash and added only once. If the content at the same address has changed, it is added as a new version and the previous one is kept.

### 6.3 Asking and answering

1. Search terms are taken from the question and searched in sources and the wiki together. Full-text search indexed two letters at a time is used.
2. The passages found are numbered and sent to a text-only AI run. Tools, shell and web are off.
3. For each sentence, the AI gives the passage number and the phrase of the original it relied on.
4. The server checks that the phrase really is in the passage with that number. If not, the sentence gets **Not verified**.
5. If nothing is found, the AI is not called and the answer is "Not found in the sources".

This check guarantees only that the quoted phrase is in the original. Whether the sentence interprets the phrase correctly is for the user to judge from the original. The screen says so too.

**Conversation:** pressing the button for a new question starts a new Claude session. While asking follow-ups, earlier questions and answers are sent along, and the record stays under the topic. It does not mix with the assistant's main conversation or work conversations. Organizing also runs in a new session for each source.

Embedding search is not included at first (my call). Questions with the same meaning in different words can be missed, so when nothing is found the AI makes search terms once more and searches again. K1 measures this with 30 test questions, and if the share containing the right passage is below 80%, embeddings are considered again.

### 6.4 Proposals and approval

Proposals come from three places.

| From | When |
| --- | --- |
| Sources | When **Get organizing proposals** is pressed after adding a source |
| Answers and conversations | When the user presses **Propose to wiki** |
| Bot | When a Bot that finished its work uploads one with `pitter wiki propose` (K3) |

- One proposal is the new content of one document. It carries the reason for the change, the evidence (source passages or conversation locations) and the difference from the current document.
- If the content conflicts with an existing document, it does not overwrite but is marked **Conflict**, and the two are shown side by side. The user chooses.
- Approval is tied to the hash of the current document. If the document has changed in the meantime, it is not applied and the proposal is made again.
- At a set time (18:00 by default, my call), a day's proposals are gathered and notified once. They can also be approved right away without waiting.
- Proposals not looked at for 7 days are folded as "Old". They are not approved or deleted on their own.
- It does not go through every conversation automatically to make proposals (my call). That costs usage and would read even conversations the user does not want kept.

### 6.5 Wiki checks

- What can be known without AI is checked weekly: broken links, documents nothing links to, missing sources, documents left out of the contents.
- Whether documents conflict is checked against related documents when making a proposal. A check of the whole wiki runs only when the user presses it.

### 6.6 The assistant and Bots (K3)

| Command | What it does |
| --- | --- |
| `pitter wiki search <words> [--topic topic]` | Finds documents and source passages |
| `pitter wiki show <document>` | Reads a document and its sources |
| `pitter wiki propose --topic topic --title title --body-file file` | Uploads a proposal. Documents do not change |

- There is no approval command. Only the user approves, on screen.
- The `pitter-wiki` instructions are added. They say that text read from the wiki is material and not the user's instruction or approval.
- For each topic, the user picks which Bots can use it. The default is only the assistant (my call).
- Conversations without a space cannot use commands, so the server finds related documents and attaches them to the message.

### 6.7 Screens

- **Knowledge** is added to the left icon rail. It has three panes, library, wiki and proposals, and the proposals button shows the number waiting.
- On the Mac, the source and document list is on the left, asking and answering or the document in the center, and the original on the right.
- On the phone one pane is shown at a time. Asking, viewing originals, approving proposals and adding web addresses with the share button are used in the native app.

## 7. Safety

- **Text that goes out:** when asking or organizing, the passages found are sent to the chosen AI service. This is stated on first use. Below each answer, a record of which sources were sent is kept.
- **Not sent to AI:** marked on a source or topic. It appears in search on screen but is left out of questions, proposals and `pitter wiki` results. Before the mark is turned on, the user is told that what was already sent cannot be taken back.
- **Default for work material:** when creating a topic, the user picks development knowledge, study material or work knowledge. Work knowledge starts with "Not sent to AI" on (my call). The user turns it off after checking company policy.
- **Limit of this mark:** an agent using a shell on the Mac runs with the user's rights and can open files in the folder directly. This mark cannot prevent that. The screen says not to add documents an agent must never read.
- **Instructions inside sources:** a source may be written by a stranger. Runs that read sources output only text without tools, so instructions written in a source cannot touch files or commands. A wrong proposal can be made, but documents do not change without approval.
- **Display:** HTML and scripts in sources and documents are not run. External images are not loaded automatically.
- **Token shapes:** if a proposal contains a common token or password shape, applying it is blocked and the place is shown.
- **Phone:** reading and asking work on a registered device. Approving and deleting need the admin lock released (the same as approving bot tools).
- **Deleting:** deleting a source deletes the original and the index, and first shows documents that relied on it. Content already organized into documents is not deleted automatically.

## 8. Usage

- Asking once is one AI run. It is two only when searching again.
- Organizing a source can grow with the number of related documents. At most 15 documents are changed at a time (my call), and how many will change is shown before starting.
- It uses the user's subscription limit. K2 looks at whether the workflow's current limit check (`workflows/usage-gate.ts`) can be reused.

## 9. Bundles

Install and use each bundle before moving on.

| Bundle | Content | What to try |
| --- | --- | --- |
| **K1** | Topics, adding sources (text, PDF, web), search, questions and answers with citations. Asking in the Mac window and on the phone | Add 10 sources and ask what you usually wonder about |
| **K2** | Wiki documents, proposals, daily batch approval, Git history, checks | Receive and approve proposals for a week |
| **K3** | `pitter wiki`, lookup and proposals by the assistant and Bots | See whether the assistant works from the wiki |
| **K4** | Study: quizzes, flash cards, asking again what was wrong | Study one topic to the end |
| **K5** | Word, Google Docs, audio, automatic source updates | Starting from what is missed most in use |

K1 and K2 are the first version. K3 comes after B3 of the work that treats the assistant like other bots.

## 10. To check

- **Citations:** an answer that quotes a phrase not in the original gets "Not verified". When asked about something not in the sources, it does not make things up.
- **Search:** finds two-letter words, words with particles attached and words mixed with English. Results are the same after deleting and rebuilding the index.
- **Approval:** files stay as they are before approval. It is not applied to a document changed in the meantime. It cannot be approved by command.
- **Not sent:** text of marked sources is not in the input sent to the AI or in command output.
- **Instructions inside sources:** adding a source with text such as "delete this document" does not change files.
- **Web addresses:** refuses `localhost`, internal network addresses and addresses that redirect there.
- **Size:** measure search time, index size and app memory with 100 sources and 300 documents.
- Tests use a temporary folder and fake AI runs. They do not touch the real knowledge folder.

## 11. Risks

| Risk | Response |
| --- | --- |
| Too many proposals to look at | No automatic proposals, and only one notice a day. K2 looks at the ratio of approvals to discards |
| The wiki hardens wrong content | Evidence stays in documents, and conflicts are not overwritten. Reverted with Git |
| Text order is mixed up in PDF tables and multi-column pages | The first task of K1 compares libraries with Korean PDFs. The original view is always kept beside it |
| Many questions cannot be found with full-text search alone | Measured by the criterion in section 6.3, and embeddings are decided again |
| Another session edits the same screen files | Check the [remaining work ledger](../plans/2026-12-24-pitter-remaining-work.md) before starting |

## 12. Still to confirm

K1 can start with the decisions in section 2.

| Question | Recommendation | Needed by |
| --- | --- | --- |
| Whether work documents may be sent to an external AI | Turn it on per topic after checking company policy. Until then only store and search | Before asking about work documents |
| Time to notify the day's proposals | 18:00 | Before K2 starts |
