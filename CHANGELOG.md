# Changelog

## 0.60.25 - 2026-11-30

- **Dependency lifecycle read tool (`get_dependency_lifecycle`) and narrowed dependency skill guidance.** Allowed `get_dependency_lifecycle` in `/devspec.remote` and updated the remote-command skill to narrow single-update dependency reads with `package_name`.

## 0.60.24 - 2026-11-30

- **Task scoping guidance and write-time oversized-task nudge (`size_check_ack`).** Claude Code's workflow prose now aligns with DevSpec's parent-Brief-aware write-time oversized-task soft nudge (`task_size_suggestion` and one-use `size_check_ack`).

## 0.60.23 - 2026-11-30

- **Stronger requirement wording guidance and write-time wording soft nudge.** Claude Code's workflow guidance now teaches agents to write requirements as durable, well-scoped, checkable principles held to a project-wide commitment bar, and documents DevSpec's write-time `wording_suggestion` soft nudge and one-use `wording_check_ack`.

## 0.60.22 - 2026-11-30

- **Final-check fix loops now stop cleanly instead of grinding forever.** Claude Code's workflow prose now aligns with DevSpec's five-finding-round fix budget, early evidence-backed escalation (`escalate_hold`), pausing further fix commits once a hold waits for your decision, and human reaffirmation (`reaffirm`) in Review.

## 0.60.21 - 2026-11-29

- **The line under the prompt says Claude is implementing a task even when DevSpec's reply to taking it was very large.** That reply often carries the task, the project's rules and every decision that applies, and Claude Code hands such a big reply back only as a note pointing to a saved file. The line missed the claim and kept saying "Answering a room message" while DevSpec showed the task being implemented. It now reads the saved reply, so it shows the task's name, and falls back to the task Claude asked for if the file can't be read.

## 0.60.20 - 2026-11-29

- **The DevSpec connection's log on your computer stays small.** When DevSpec kept turning down the same background report, the plugin wrote the full message into its log every 25 seconds for as long as the connection ran, and the log was never trimmed. It now writes the message once, then a short line every quarter hour saying it is still happening and how many times, and the log is trimmed to its newest part once it passes 5 MB.
- **You can see what DevSpec is still turning down.** The connection's status (`remote-control-state.mjs status`) now lists any standing refusals, in full.

## 0.60.19 - 2026-11-29

- **A prompt typed into a Claude Code terminal connected to DevSpec without a room starts sooner.** It no longer waits for an extra DevSpec call before Claude sees it. DevSpec still shows the agent Working on it straight away, and the plugin reports the prompt's work to DevSpec in the background. A quick answer that finishes before DevSpec has replied to that report is not shown as Working again afterwards.

## 0.60.18 - 2026-11-29

- **When DevSpec is slow to answer, Claude Code's plugin no longer loses what it was reporting.** Claude Code stops each plugin step after a few seconds. Some steps, such as the ones that report a helper agent finishing or a background job starting, waited exactly that long for DevSpec, so a slow answer got the step stopped before it could note the failure or tidy up. Every request DevSpec is sent from one of these steps now gives up with a couple of seconds to spare, however many requests the step makes.

## 0.60.17 - 2026-11-29

- **The line under the prompt stops saying Claude is handling a notice once it has dealt with it.** DevSpec asks Claude to settle most notices quietly, without replying in the room, so the notice's label used to stay up for the rest of the turn. Now it goes back to what Claude is actually doing as soon as Claude acts on the notice, and a notice that needs nothing doesn't take over the line at all. A turn that a notice started still shows that notice while Claude handles it.

## 0.60.16 - 2026-11-29

- **An automation that arrives while Claude is answering a room message no longer takes over what Claude says it's doing.** DevSpec and the line under the prompt keep naming the room message, and the turn's Activity stays with it. The automation takes over when Claude actually starts on it. An automation that arrives without naming its run never clears what Claude was doing.

## 0.60.15 - 2026-11-29

- **A finished turn can no longer come back as Working.** If a turn ended while Claude Code was still waiting for DevSpec to confirm it had picked up a check, a notice or an automation, the late confirmation brought the finished turn back. DevSpec then showed the agent Working on old work, and the line under the prompt showed it too, for up to a day. The confirmation now only updates the turn it was sent for, and only while that turn is still going.

## 0.60.14 - 2026-11-29

- **The room shows Claude as Working while helpers it restarted are still going.** When Claude restarts a helper agent, or sends a message to one that is still running, the room keeps showing Working until that helper finishes, even after the turn that restarted it has ended. Until now only helpers started fresh counted, so after a usage limit Claude could restart its helpers and show as Idle for hours while they worked.
- **A turn Claude Code starts by itself is shown as work.** When Claude Code carries on after a usage limit resets, or wakes because one of Claude's own helpers or background jobs finished, the room shows Working for as long as the turn runs. It carries on whatever the last open piece of work was, or shows as Claude's own work. The line under Claude Code's prompt says "Working" for it, not "Answering a terminal prompt".
- No room message is marked as picked up by any of this.

## 0.60.13 - 2026-11-29

Dependency updates follow DevSpec's current rules. When Claude Code reviews a dependency update, such as a Dependabot or Renovate pull request, or checks one on the live site after it deploys, it now follows the dependency rules DevSpec serves rather than an older summary of them kept in the plugin, so it keeps up when those rules change.

## 0.60.12 - 2026-11-29

Room messages arrive even when optional reference data is unreadable. Related rooms appear once in the room file with their optional match reason.

## 0.60.11 - 2026-11-28

- **When Claude hands work to subagents, the room's Activity gets only the subagent list it shows, not a second written-out copy.** That copy went nowhere anyone could see it, so it is no longer sent. Activity shows the same subagents as before, live and after they finish.
- Needs DevSpec's matching update, which accepts Activity without a text copy.
- Update the plugin and start a new conversation to pick this up.

## 0.60.10 - 2026-11-28

- **The DevSpec line under Claude Code's prompt now says what Claude is doing for DevSpec right now, in the same words DevSpec shows.** Instead of a short task code, it reads, for example, "Ruling on conflict check", "Ruling on duplicate check", "Fixing broken PR #412", "Running “Nightly dependency sweep”", "Answering a room message" or "Implementing “Fix the login redirect”". It shows the same way when the terminal is connected without a room.
- **A check or notice that arrives while Claude is working on a task shows its own label until it's dealt with**, then the line goes back to the task. The label stays up between steps and while Claude waits on its own background work, and clears when the work ends.
- The line only reads what the plugin already knows. It adds no requests to DevSpec and no messages to the room.
- Update the plugin and start a new conversation to pick this up.

## 0.60.9 - 2026-11-28

- **Background checks, notices, and automations no longer accidentally pick up a waiting room message.** When Claude started working on a check job, a DevSpec notice, an automation run, or a terminal prompt while a room message was waiting in the queue, the plugin used to send an unnamed pickup that could steal the waiting message and mark it as being worked on before Claude saw it. The plugin now names the exact kind of work Claude is doing (a room message, terminal prompt, notice, check job, or automation run) and never sends an unnamed pickup, so waiting room messages stay waiting until Claude actually picks them up.
- **Long turns stay alive for up to 24 hours with continuous progress tracking.** Each tool call and background job update now advances Claude's progress marker, the last-resort no-activity cutoff is now 24 hours to match DevSpec, and held turns preserve what Claude is working on across background waits until all owned work finishes.
- Update the plugin and start a new conversation to pick this up.

## 0.60.8 - 2026-11-26

- **A message sent while Claude is still catching up on a room no longer waits up to 45 seconds.** When Claude joins or resumes a busy room, it reads the room's earlier messages page by page. A message that arrived during that catch-up used to be forgotten by the next page, so Claude slept until its safety timer before noticing it. Now Claude remembers every nudge from DevSpec until it has actually read the latest messages, and checks again straight after catching up.
- **A check-in that fails or times out is retried after its short back-off**, instead of Claude going back to sleep until the next nudge or the 45-second safety timer.
- An answer to one of Claude's own questions no longer counts as having read the room, nor does a "nothing new" answer DevSpec could not actually check, or a check-in whose check jobs or automation runs could not be saved; each of those keeps the nudge for the next check-in. An idle Claude makes no more check-ins than before.
- Update the plugin to pick this up; it applies to the next connection.

## 0.60.7 - 2026-11-26

- **Inventory Map connections are now recorded directly as live editable links.** Updated Claude's remote Inventory guidance to use `manage_inventory_connections` with `action: "record"` (with codebase/config evidence) so verified connections go straight onto the Inventory Map without a confirmation gate.
- Update the plugin and start a new conversation to pick this up.

## 0.60.6 - 2026-11-25

- **Claude can now read, propose, confirm, and remove Inventory Map connections in remote sessions without stopping for approval.** Connection changes are attributed to the person who asked, just like other Inventory writes.
- **Updated Inventory guidance.** Claude's remote instructions now cover looking up curated platform fields (`profile_for_provider` / `profile_for_resource_type`), attaching matching Documents and Memories as companions, handling duplicate pre-screening previews (`preview_required` / `preview_ack`), and proposing verified connections with codebase/config evidence via `manage_inventory_connections`.
- Update the plugin and start a new conversation to pick this up.

## 0.60.5 - 2026-11-21

- **A commit is no longer stopped because DevSpec could not be reached when Claude claimed a task.** If Claude claims a task and the plugin cannot record the claim, for example because the claim's reply was too large to read and DevSpec could not be reached to look the task up, Claude's next commit now goes through, with a note on how to link it to the task. Before, every commit without a task reference was stopped until then, even while you were offline.
- A commit is still never tagged with an older task while a newer claim could not be recorded. If DevSpec did confirm the newer claim, the commit is stopped and Claude is asked which task it belongs to, as before. With several tasks claimed, a commit is still stopped and Claude is asked which one, and with one claimed, Claude's commits are still tagged with it automatically.
- Checking a commit still makes no call to DevSpec: whether the claim was confirmed is settled when Claude claims the task.
- Update the plugin and start a new conversation to pick this up.

## 0.60.4 - 2026-11-20

- **Going ahead on a decision conflict follows what DevSpec accepts.** The notice-handling prompt no longer tells Claude that a bare **Go ahead** on work that conflicts with a decision, convention or requirement is refused until the record is edited first. When you let the work go ahead, DevSpec accepts the answer and marks the overruled record as needing an update.
- Update the plugin and start a new conversation to pick this up.

## 0.60.3 - 2026-11-20

- **A commit made when no task is claimed now goes through, with a note, instead of being stopped.** Updates and automation work that need no task commit normally. The note tells Claude the commit carries no task reference, and that if the work does belong to a task, claiming it before the next commit gets the reference added automatically.
- With one task claimed, Claude's commits are still tagged with it automatically. With several claimed, a commit is still stopped and Claude is asked which task it belongs to, because the plugin never guesses.
- Update the plugin and start a new conversation to pick this up.

## 0.60.2 - 2026-11-20

- **Claude now suggests turning a recurring problem into a requirement when one comes up.** Before, the instructions told Claude that a requirement is only ever asked for, so it waited for you to use the word "requirement" yourself. Now, when you point out a mistake that keeps creeping back in across tasks, or state a non-negotiable project-wide "always" or "never" rule that can be checked against what future work actually delivers, Claude explains what a requirement is and asks whether you want to record one — while still never saving a requirement without your yes.
- Update the plugin and start a new conversation to pick this up.

## 0.60.1 - 2026-11-20

- **Claude's instructions defer to DevSpec on held work.** When work is held, and when work that reverses a decision can be kept, Claude now follows what DevSpec tells it at that moment instead of a copy of the rule written into the plugin, so its guidance stays right when DevSpec's rules change.
- Update the plugin and start a new conversation to pick this up.

## 0.60.0 - 2026-11-20

- **Updating from a version before 0.54.0? Run `/devspec:devspec.login` once after you update.** Claude Code signs in to DevSpec through your browser, and is signed out of DevSpec until you do (see 0.54.0).
- **A message sent while Claude Code is busy is now started.** When you send Claude Code a message from DevSpec while it is already working, it receives the message at its next step, and DevSpec now shows that message as being worked on. Before, DevSpec could leave it showing as waiting for the whole turn. Claude Code now tells DevSpec which message it has started each time it picks one up, and which ones it has finished when a turn ends, so a message that arrives just as a turn ends is never marked finished before Claude Code has seen it.
- **Checks move on when Anthropic stops Claude Code for a usage limit.** If a turn ends because Anthropic refused Claude Code for a usage or rate limit, Claude Code tells DevSpec, and for the next 15 minutes checks go to another agent instead of waiting on this one. The first turn that runs again clears it.
- **Merge when cleared now switches on.** Claude switches on DevSpec's Merge when cleared as it records its work on a task, or as it records its review of a Dependabot or Renovate update. Earlier versions told it to switch it on in a place that did nothing.
- **Held work clears the way DevSpec clears it.** When work is held because it breaks a requirement or clashes with a decision by accident, Claude fixes it on its branch and records the work again, and DevSpec's next check clears the hold with no one's OK needed. Only work that reverses someone's decision waits for an OK.
- **Checks on Claude's own changes.** DevSpec offers a check to a spare agent first, and to the agent that made the change only when none is free. Claude no longer expects every check on its own work to come to it, and rules any that DevSpec says are still waiting for it before carrying on.
- **More of DevSpec works in a session you drive from your phone or the web without stopping for approval:** reading and updating the project's inventory, recording a review of a Dependabot or Renovate update, reading tasks, decisions, conventions, discussion points, automation runs and a task's testing brief, and spinning off a task. Inventory changes and dependency reviews are recorded for the person who asked, like every other DevSpec change.
- **Tickets from other tools.** When a task resolves a ticket, issue or error from another tool, Claude links it to the task.
- **Notices with long links are shown.** A notice from DevSpec whose link was longer than 500 characters showed as unreadable; it is now shown like any other.
- **The README's data-handling section is up to date.** It now says that the text of each substantive prompt is sent to DevSpec to find the project records that bear on it, lists the folders the plugin writes for recall and commit tracking, and describes where each hook runs today.
- `/devspec:devspec.remote` now suggests `--name` for choosing the agent's codename.
- Update the plugin and start a new conversation to pick this up.

## 0.59.0 - 2026-11-19

- **A connected Claude Code that is waiting for work now listens instead of asking.** With remote control on, the plugin keeps one connection open to DevSpec, and DevSpec tells it the moment something arrives for it. While nothing is happening, it no longer asks DevSpec every 25 to 30 seconds whether anything has changed. It checks in once every 45 seconds, so DevSpec can keep showing it as connected. This takes a large share of routine load off DevSpec for every agent that sits connected and idle.
- **Messages still arrive straight away.** When DevSpec pushes something, the plugin fetches it at once. When you start working in the terminal, or a turn ends, the plugin tells DevSpec within about a second, as before.
- **Nothing is missed if the open connection drops.** The plugin reconnects. If it cannot, it goes back to asking DevSpec every 25 to 30 seconds, the way earlier versions did.
- Update the plugin and start a new conversation to pick this up. A conversation that is already connected keeps the earlier behaviour until it is restarted.

## 0.58.0 - 2026-11-16

- **Checks and notices reach Claude Code at its next step.** When DevSpec sends a check to rule, or a notice about Claude Code's own work, while Claude Code is busy, it now arrives as soon as the step in progress finishes. Until now it waited for the whole turn to end. It never arrives part-way through a step, and when Claude Code is idle it arrives straight away, as before.
- **Everything waiting arrives together.** All the checks and notices waiting at that moment are handed over at once, so Claude Code deals with them in one pause and then carries on with what it was doing. They used to arrive one per turn.
- **The request in progress is left alone.** A check or notice that arrives while Claude Code is answering someone changes nothing about that request: its work is still recorded for the person who asked, the room shows the same working state, and nothing extra is posted in the room. Taking a check and recording its rulings count as the check's own work, whoever's request is in progress.
- **Claude Code is told where to read how a check is ruled before it takes one.** The message announcing a check now points to DevSpec's own instruction for ruling it, which covers handing a check to a helper agent so its entries stay out of the main conversation.
- Commands, Stop and other controls, and answers to a question Claude asked are delivered as before.
- A check or notice that an earlier version was still holding back when its listener stopped is handed over once, the next time the listener starts.
- Update the plugin and start a new conversation to pick this up.

## 0.57.1 - 2026-11-15

- **Project recall gets 5 seconds instead of 3.** After a quiet spell the first lookup on a prompt can take over 2.5 seconds, and at the old 2.8-second limit that prompt went ahead with no cards. The request is now abandoned at 4.8 s and the helper exits by itself at 5 s; DevSpec's own limit moved up in step and now counts from when the request reached it, so it has answered or given up before the plugin stops waiting. A lookup that comes back sooner is used as soon as it arrives, so the normal case is no slower, and signed out, no project, or DevSpec slow or down still lets the prompt through with nothing added.
- Claude Code's own time limits for the plugin's prompt hooks were raised to match, so the plugin, not Claude Code, decides when to give up.
- Update the plugin and start a new conversation to pick this up.

## 0.57.0 - 2026-11-13

- **Claude asks before it records a decision.** When a choice looks like a decision, Claude asks you whether it was deliberate and why, and records it only when you confirm, with the reason you gave. A no, or no answer, records nothing. It never records a decision on its own initiative or guesses the reason from the code. A task's intent is written in your own everyday words, with your reason.
- **Requirements.** Before recording a requirement, Claude explains what one is: a standing rule that every later piece of work is checked against, unlike a decision, which later work can revisit. It records one only when someone asks for it. A Maintainer's or the project lead's yes records it straight away; anyone else's yes is a proposal. Before handing work in, Claude checks it against the requirements that apply, reads the documents they link in full, and records which requirements it saw the work meet.
- **When a save overlaps an existing record.** If a new memory or task closely matches an existing one, Claude prefers to update or extend the existing record, talks a previously turned-down idea through with you before reviving it, and creates a separate record only when one is genuinely meant. Before writing a guide or runbook, it looks for an existing one first.
- Claude can use DevSpec's requirement tools without stopping for approval in a session you drive from your phone or the web, and each requirement change is recorded for the person who asked.
- Update the plugin and start a new conversation to pick this up.

## 0.56.0 - 2026-11-13

- **Project recall at every substantive turn.** Before a prompt you type (or send through Claude Code's Remote Control, or an SDK turn) and before a DevSpec command this conversation receives, Claude Code asks DevSpec which of the project's records bear on it and adds DevSpec's cards after the prompt: every requirement that applies, standing documents and runbooks, decisions and conventions, active, deferred and turned-down plans, and past shipped work. The plugin passes DevSpec's block through as written, so record kinds DevSpec adds later need no plugin update. Nothing is added when nothing qualifies, and never for a slash command, a short acknowledgement, a /loop firing, another session's message, a check job or a notice. There is no file-edit hook.
- **Once per conversation, unless it changes.** The cards a conversation was shown are kept by kind, id and version in `~/.devspec/recall/claude-code/<conversation>.json` (readable only by you; at most 512 entries and 32 KB; files untouched for 30 days are removed), so an unchanged record is not shown again and an edited one is. Compaction clears them, so the records can return after the conversation was summarised.
- **One delivery per prompt.** The hooks module adds the cards (`prompt.submit` context, at the turn's tail, beside the room's copy of the prompt rather than after it); the `UserPromptSubmit` command hook does it only on Claude Code builds without hooks modules. A DevSpec command is recalled on its whole text from the room transcript, even when Claude Code shows the model only its first 500 characters, and once however many notifications carry it.
- **Never in the way.** Signed out, no project for the folder, DevSpec slow or down: the prompt goes ahead with nothing added. The request is abandoned at 2.8 s and the helper exits by itself at 3 s. It reads the sign-in without renewing it; a renewal that is due runs in its own process.
- Update the plugin and start a new conversation to pick this up.

## 0.55.3 - 2026-11-12

- **Claude knows about open incidents.** When something in your project is broken and DevSpec has an open incident for it, Claude sees it alongside each command and in the room, so it does not start a second fix for the same breakage. It never wakes an idle Claude Code. Claude can read, report and work on incidents when you ask, without stopping for approval in a session you drive remotely. When follow-up on a failed check or deployment runs into a breakage Claude cannot fix on its own branch, it reports an incident linked to the blocked pull request and task.
- Commits that are not linked to any task are tracked by DevSpec itself; Claude's instructions no longer describe taking ownership of them.
- Update the plugin and start a new conversation to pick this up.

## 0.55.2 - 2026-11-12

- **Claude stays quiet in the room once a notice is settled.** When DevSpec tells Claude about something in its own work that the conversation has already settled, Claude deals with it without posting. It replies in the room only when a choice, a hold, a rejection or a block still needs a person, or when what it changed touched someone else's record.
- Update the plugin and start a new conversation to pick this up.

## 0.55.1 - 2026-11-12

- **Checks that are already settled no longer wake Claude Code.** When a check waited behind a running turn, Claude Code now asks DevSpec whether it still needs ruling just before handing it over, and skips it if DevSpec has settled or withdrawn it. If DevSpec cannot be reached, the check is handed over as before, so none is lost.
- Update the plugin and start a new conversation to pick this up.

## 0.55.0 - 2026-11-09

- **Every change goes through a pull request.** Claude builds each change on its own branch and opens a pull request into the repository's tracking branch wherever pull requests are supported, small changes and unprotected branches included. It never merges before DevSpec's check has passed, and ends its turn instead of watching checks, so it stays free for the checks DevSpec sends it. This version also asked Claude to switch on DevSpec's Merge when cleared, but named the wrong place to do it, so it did not take effect; 0.60.0 fixes that.
- **A one-time nudge to merge.** When a pull request with Merge when cleared has passed every check on its current commit and DevSpec's GitHub App cannot merge it itself, DevSpec asks Claude once to merge that exact commit with your GitHub credentials.
- Update the plugin and start a new conversation to pick this up.

## 0.54.1 - 2026-11-08

- **Browser sign-in polish.** The page you return to after approving Claude Code shows the DevSpec logo and suits light and dark mode, `/devspec:devspec.login` puts the browser link on its own line with a clearer hint about `--code` on a remote machine, and the confirmation tells you to restart Claude Code to finish connecting.
- Update the plugin and start a new conversation to pick this up.

## 0.54.0 - 2026-11-08

- **Updating from an earlier version? Run `/devspec:devspec.login` once after you update.** Claude Code now signs in to DevSpec through your browser, and is signed out of DevSpec until you do.
- Run `/devspec:devspec.login`, approve Claude Code on DevSpec's page, and that one sign-in serves Claude Code's own DevSpec tools, remote control and commit tracking. It renews itself before it expires and lasts until you run `/devspec:devspec.logout` or disconnect Claude Code on DevSpec's Agent setup page. After signing in, reconnect DevSpec's tools in `/mcp` (choose devspec, then Reconnect) or start a new session.
- On a machine your browser cannot reach, such as over SSH, the login command shows a link instead of opening a browser. Approve it anywhere, then paste back the code DevSpec's page shows. `/devspec:devspec.login --code` chooses this yourself.
- Staging and production sign-ins are kept side by side, so switching the plugin's DevSpec server never needs a fresh sign-in. The sign-in is saved in `~/.devspec/claude-code/auth.json`, readable only by you, and only for the server that approved it.
- When the sign-in stops working, Claude Code says so plainly: at startup if you are not signed in to the plugin's server, if the sign-in has ended, or if DevSpec says Claude Code was disconnected, and whenever DevSpec refuses it during remote control. Each message says to run `/devspec:devspec.login`. A remote control connection whose sign-in is refused now stops and tells you, rather than retrying out of sight.
- Retired: the plugin's token setting and reading DevSpec tokens from a project `.mcp.json` or `~/.claude.json`, with the warnings that went with them.
- Update the plugin and start a new conversation to pick this up.

## 0.53.0 - 2026-11-07

- Claude Code can now rule three more kinds of DevSpec check: open tasks that may be out of date because a discussion point was settled, open tasks that may be out of date because a Goal or one of its outcomes changed, and the whole-backlog out-of-date scan started from the Tasks page. Each one says what it is when it arrives, for example "an out-of-date check is waiting, raised by the settled discussion point …". Claude rules them like any other check. The plugin now asks DevSpec for version 2 of check jobs, which carries these. Checks no longer show a high-risk count, because version 2 does not send one.
- DevSpec now labels every notice it sends Claude Code about its own work: either it needs a person, or it is for the record. Claude replies in the room only to notices that need a person. A for-the-record notice, such as a pending edit going live or a duplicate of your own task, arrives with no way to reply to it in the room. Any housekeeping it asks for is done quietly, because the outcome is already on the record and in Review. If DevSpec turns down a reply because it was about for-the-record notices only, that is expected, and nothing is retried or reported.
- Claude no longer posts in the room about ruling checks. The plugin's instructions now point to DevSpec's own rules for when to speak about notices and checks, instead of repeating them. That includes not telling you about folding a duplicate of your own task into the existing one. If a change Claude makes for a for-the-record notice touches someone else's record, DevSpec marks the result and Claude tells you what it changed.
- This version needs a DevSpec server with check jobs version 2 and notice labels.
- Update the plugin and start a new conversation to pick this up.

## 0.52.6 - 2026-11-05

- The four hooks that report your commits (after a tool runs, and when a turn or subagent stops or fails) are now plain command lines that run the plugin's own commit-observer script with a fixed argument, like every other hook. They used to read the conversation id out of the hook input with search patterns first, which the Anthropic plugin directory reads as a possible unpinned package launcher. The check for a waiting commit now happens inside the script, which stops before loading anything else when nothing is waiting. Commits are reported exactly as before.
- A test fails if any hook command line uses a pattern-matching tool or builds a value from a command substitution other than reading the hook input.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.52.5 - 2026-11-05

- Updated `README.md` and the startup connection setting description to accurately cover conflict, duplicate, and **Possibly outdated** screening across shared memory, sessionless **Agents** page availability versus session room attachment, check-ruling and automation wake behavior, single-claim commit tagging across linked repositories (including Git worktrees) and `.devspec/project.json`-pinned folders, observed criterion verification, Protected intent holds, and GitHub pull-request checks.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.52.4 - 2026-11-05

- A check or notice waiting for Claude Code's current turn no longer holds up anything behind it. Room commands, Stop and other controls, and answers to a question Claude asked still reach it straight away. The waiting checks and notices then follow one per turn, in the order they arrived.
- A turn kept open only because Claude Code is waiting on its own background work no longer counts as busy for this. Claude Code is idle then, so it takes the next waiting check or notice straight away instead of after the background work finishes.
- Restarting the listener keeps the waiting checks and notices. Each is still delivered exactly once, and nothing delivered before the restart arrives again.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.52.3 - 2026-11-04

- Checks and notices about Claude Code's own work now wait until its running turn finishes and then run one at a time in the order they arrived, rather than interrupting mid-turn.
- System notices place their notice ID, summary and inbox location at the start of the notification line so Claude Code's notification length cap never cuts them off, and starting a notice turn does not carry over who asked for the previous turn's command.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.52.2 - 2026-11-04

- When DevSpec's check finds that a task Claude Code just wrote for you duplicates one that already exists, Claude now sorts it out there and then instead of leaving a flag for later. If the existing task is yours, or one you're allowed to change, Claude adds anything new to it, closes the new one as its duplicate and tells you. If it's someone else's, Claude asks you whether to add to it, which waits for that person's OK, or to keep yours separate, recorded as not a duplicate with your reason.

## 0.52.1 - 2026-11-04

- When Claude Code changes one of your team's decisions, conventions or requirements for someone in a DevSpec room, DevSpec can now answer that the change is accepted but not yet in effect: what is in force stays until the change's checks are ruled, then the change takes effect by itself, or it waits for the OK of the person DevSpec names. The plugin's instructions now tell Claude what that answer means and to follow DevSpec's own note on it.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.52.0 - 2026-11-04

- Claude Code can now rule DevSpec's checks on its own changes. When Claude Code changes something in your project, DevSpec checks the change for conflicts with what your team decided, for duplicates and for records it makes out of date. That check now goes first to the Claude Code that made the change, since it already knows what it did. Claude takes it, rules every entry by the check's own definition, reading any linked supporting document in full first, and then carries on with what it was doing. If it cannot rule the check, it hands it back and DevSpec rules it as before.
- Claude Code tells DevSpec it can receive check jobs on every check-in, and DevSpec sends them only to a Claude Code that says so. Older versions of the plugin keep working as before, and DevSpec rules their checks.
- A check job that arrives while Claude is working on something you asked for does not change who that work is recorded as asked by.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.11 - 2026-10-31

- If you also use Cursor's command-line agent, this plugin now stays out of the way there. Cursor loads the Claude Code plugins on your computer and runs their background steps. Ending a Cursor conversation could disconnect a DevSpec-connected Claude Code conversation, and this plugin's steps could act on Cursor's conversations. Now none of them does anything inside Cursor, where DevSpec's Cursor plugin does that work. Nothing changes in Claude Code.
- Cursor also lists this plugin's skills. Each now says it is for Claude Code only, so Cursor's agent leaves them alone.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.10 - 2026-10-30

- If you're on a Claude Pro or Max plan, DevSpec now shows how much of your 5-hour and weekly usage limits each Claude Code agent has used, next to its context level on the Agents page and in a session's Agents list. A limit that's nearly used up stands out, and hovering shows when it resets. The plugin reads these figures from Claude Code at the start and end of every turn, along with the model and context level it already reports. Nothing is shown for Claude Code on an API key, which has no such limits.
- Fixed the plugin version Claude Code sends DevSpec with each request. 0.51.9 still reported itself as 0.51.8, so DevSpec could have shown an up-to-date agent as needing an update.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.9 - 2026-10-30

- When Claude Code can't answer a message sent from a DevSpec room, because it is signed out, has hit a usage limit, has a billing problem, or Anthropic's service is down, the room now says so straight away instead of staying silent. The reply is Claude Code's own error message, word for word (for example "Login expired · Please run /login"), with a line saying that anything it asks for is done on the computer Claude Code runs on, and to send the message again once that's sorted. The message then counts as answered, and the agent stops showing as working. Nothing is posted for a prompt typed in Claude Code's own terminal, where the error is already in front of you. This uses Claude Code's `StopFailure` hook, which runs in place of the normal end-of-turn hook when an error from Anthropic's service ends a turn.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.8 - 2026-10-30

- The plugin's skills no longer show up in the `/` command menu. They are instructions Claude reads for itself (handling a DevSpec message, asking you a question, session plans and polls, pinning a folder), so running one yourself did nothing useful and made it look as if DevSpec had two remote commands. Claude still loads each one when it needs it. The commands you run are unchanged: `/devspec:devspec.remote`, `/devspec:devspec.remote-stop` and `/devspec:devspec.project`.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.7 - 2026-10-30

- Updated `devspec-remote-command` task guidance for required task dismissal categories (`duplicate`, `replaced`, `outdated`, and `not_wanted`) on `update_task` (`lifecycle: "dismissed"`), including `target_task_id` linking, held-replacement behaviour for unmerged replacements, and required rejection notes on `not_wanted`.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.6 - 2026-10-30

- Remote-controlled Claude Code sessions can now read and manage project goals and outcomes without stalling at a terminal permission prompt (`get_goals`, `get_project_goals`, and `manage_goals` are pre-approved in `/devspec:devspec.remote` and `devspec-remote-command` in both plugin and manual MCP tool forms).
- Goal and outcome writes via `manage_goals` now carry the active command's `request_ref` attribution, matching every other judged DevSpec write.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.5 - 2026-10-30

- Fixed a loop that could use up all of your computer's memory. DevSpec's plugins for Claude Code, Pi and Antigravity each put a stand-in for `git` in front of the real one, so they can tag and report commits. When two of them were on the same PATH, for example when Claude started a Pi session or ran Pi's tests, each took the other for git and they passed every git command back and forth, starting a new process each time. The stand-in now recognises any DevSpec plugin's stand-in and always runs the real git. If an older version of another plugin still sends a command round in a loop, the command stops at once with a message saying so, instead of exhausting memory.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.4 - 2026-10-27

- Resolved Anthropic plugin directory portal validation findings in unit test fixtures (`hooks/scripts/interaction-events.test.mjs` and `hooks/scripts/devspec-remote-poll.test.mjs`).
- Added a "How It Works & Data Handling" disclosure section to `README.md` detailing the plugin's hooks, modules, local state files, and network calls for Anthropic directory security review.

## 0.51.3 - 2026-10-27

- Overhauled `README.md` and `.claude-plugin` marketplace descriptions with a clear overview of DevSpec's capabilities for Claude Code users, a streamlined 3-step Quick Start, and complete `/devspec:*` command reference.
- Added `.claude-plugin/icon.png` (512x512) and `privacyPolicyUrl` (`https://devspec.ai/privacy`) to `.claude-plugin/plugin.json` so `claude plugin validate` passes with zero directory warnings.

## 0.51.2 - 2026-10-27

- The plugin's simpler commit check now uses DevSpec's rule for which repositories belong to your project: a repository whose remote address is one of the project's repositories, or one with a `.devspec/project.json` pin. That check reads Claude's commit commands where the plugin's stand-in for `git` does not run, and it also shows the reminder when Claude edits with no task claimed. A DevSpec server listed in a folder's MCP configuration no longer counts: it says DevSpec is used there, not that the repository is your project's. So a commit in a repository your project does not track is never stopped or tagged because of that entry, and one your project does track is checked by its remote even without a pin. The plugin still reads DevSpec credentials from the MCP configuration as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.1 - 2026-10-27

- The plugin's instructions now match DevSpec's current rules for commits. Claude writes a task's tag into a commit message itself only when the plugin did not add it. That happens when Claude has to choose between several claimed tasks, or when it commits where the plugin does not see the commit, such as Claude Code's PowerShell tool on native Windows. When the plugin adds the tag, it now tells Claude as well as showing it in the terminal.
- Recording an implementation no longer suggests naming the commit: DevSpec links the commits itself.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.51.0 - 2026-10-27

- Full commit tracking now works on native Windows when Claude Code's PowerShell tool is turned off. Add `"CLAUDE_CODE_USE_POWERSHELL_TOOL": "0"` to the `env` section of `%USERPROFILE%\.claude\settings.json` and start a new conversation. Claude then runs its commands in Git Bash, which needs [Git for Windows](https://git-scm.com/downloads/win), and every commit is reported to DevSpec and tagged with its task, as on macOS and Linux. That includes commits made by scripts, in background commands, in Monitor commands and by subagents.
- Tested with real Claude Code on a Windows machine, in GitHub Actions, on every change to the plugin's hooks.
- While the PowerShell tool is on, which is the default on native Windows, nothing changes. The plugin adds nothing to the session's environment file, so the plugin's own settings still reach PowerShell commands. Commits made in PowerShell are not checked or tagged automatically. Commits made through the Bash tool get the simpler check, which covers plain commit commands only.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.50.3 - 2026-10-27

- Corrected the README about native Windows. Claude Code's PowerShell tool is on by default there, and commits Claude makes through it are not checked or tagged automatically. Commits made through Claude's Bash tool get the simpler check, which covers plain commit commands only. For full commit tracking, use WSL. The sentence about which setups get full commit tracking is unchanged.
- Groundwork for native Windows, not yet switched on: the plugin's stand-in for `git` now works under Git Bash. It handles Windows and Git Bash spellings of a path, spaces in paths, and the real `git.exe`. The plugin's check that a script was run directly now compares Windows paths correctly. Its tests run on Windows and Linux in GitHub Actions. The stand-in still does not start on native Windows: Claude Code's PowerShell tool never applies the setting that puts it in place, and turning it on would stop the plugin's other session settings from reaching PowerShell commands.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.50.2 - 2026-10-27

- The README now says which setups get full commit tracking: "Full commit tracking — every commit reported to DevSpec and tagged with its task automatically — needs macOS, Linux, or Windows through WSL." On native Windows, the plugin uses a simpler check that reads the commit command Claude runs. It catches plain commit commands, but not commits made by scripts, in background work or by subagents.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.50.1 - 2026-10-27

- Restored: a task tag Claude writes into a commit message itself is checked with DevSpec again before the commit is made, now inside the plugin's stand-in for `git`. Since 0.17.0 a tag that names no task in the project, usually a correct short code with a wrong ending, stopped the commit with the likely cause. 0.50.0 had dropped that check wherever the stand-in runs, so such a commit would have linked to nothing.
- Only a definitive answer that the tag names nothing stops the commit. If DevSpec cannot be reached, or does not answer clearly within 2.5 seconds, the commit goes ahead. A commit without a tag still makes no network call, whether the stand-in adds the tag for Claude or stops the commit because no task is claimed.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.50.0 - 2026-10-27

- In any of your project's repositories, Claude's commits now carry their task's tag automatically when Claude has claimed one task, however the commit message is written. That includes the multi-line forms the plugin used to miss: a heredoc piped into `git commit -F -`, `-m "$(cat <<'EOF' … EOF)"`, and a message file given with `-F`. The plugin's private stand-in for `git` adds the tag to the message's subject before git runs. Your own message file is never edited; the stand-in uses a private copy.
- A repository counts as the project's when its remote address is one of the project's repositories, or when it has a `.devspec/project.json` pin. It no longer needs a pin or a DevSpec `.mcp.json` entry, so tagging now works in an ordinary clone or worktree.
- With no task claimed, a commit in the project's repositories is stopped before git runs, and Claude is told to claim the task and retry the same commit. With several tasks claimed, Claude is asked to name the right one, because the plugin never guesses. Nothing in the repository changes when a commit is stopped.
- Amends, fixups, squashes, reused messages, `--no-edit`, messages that already name a task, and every repository outside the project are left exactly as they are.
- The plugin's older reader of Claude's shell commands now runs only where the stand-in cannot: on Windows, and in conversations started before 0.49.0. The reminder shown when Claude edits with no task claimed now also appears in the project's repositories without a pin, and stops once the conversation has claimed a task anywhere.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.49.1 - 2026-10-27

- When a commit is stopped because no task is claimed, Claude is now told to claim the right task and retry the same commit. The task's tag is added to the commit automatically, so Claude no longer has to type a task id it could get wrong. The reminder shown when Claude edits with no task claimed says the same.
- Claude writes a task's tag itself only when it holds several claims and must say which one a commit belongs to, because the plugin never guesses. A commit stopped for a bare, unquoted message just needs the message quoted. A tag that names no task can be removed, and with one task claimed the right one is added.
- The README now describes commit credit accurately. While Claude is connected, each commit it makes is credited to Claude. A commit reaches a task through the task's tag, which the plugin adds when exactly one task is claimed in a folder linked to the project, or when Claude records its implementation.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.49.0 - 2026-10-27

- Every commit Claude makes is now reported to DevSpec by git itself, so it is credited to Claude and the work it was doing. Before, only some commits were reported, and only in a folder with a DevSpec project pin.
- How it works: for each conversation, the plugin puts a private stand-in for `git` first on the `PATH` of the shell commands Claude Code runs, through the environment file Claude Code applies to every one of them. That covers Claude's own commands, its subagents, background commands and Monitor commands. The stand-in runs the real git unchanged. When git reports that it made a commit, the stand-in notes the full commit id, the branch and the repository's address. The plugin then reports the commit, and DevSpec decides which project the repository belongs to.
- Commits are caught whether Claude runs `git -C`, a chained command, a script, an alias, an amend or a commit in a linked worktree. Claude's command text is never read to decide whether a commit happened.
- Nothing is installed in your repositories, and your git configuration and hooks are untouched. A repository no longer needs a `.devspec/project.json` pin to be reported. The pin is used only when a repository has no remote address.
- If a report can't be sent, Claude's git command still succeeds. The report is retried a few times, and every report, refusal and drop is written to `~/.devspec/git-observer/commits.log`. Commits made while Claude was not connected to DevSpec, and commits you make yourself outside Claude, are not reported as Claude's.
- On Windows, where the stand-in does not run yet, the previous recogniser still reports the commits it can.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.48.1 - 2026-10-27

- Fixed: when the plugin's folder path contains a space, the commits Claude makes are reported to DevSpec again, so they are credited to Claude and the task it was working on. Until now none were reported from such a path, and no error was shown. The check that let a script run only when Claude Code started it compared two spellings of the same path, and they differ when the path contains a space.
- Every plugin script now makes that check the same way, comparing real paths. A script reached through a symlinked folder, such as a linked `~/.claude`, also runs as it should. A test fails if any script makes the check another way, and another test reports a commit from a plugin folder whose name contains a space.
- The project-scope test runs again on current Claude Code, which loads DevSpec tools through tool search before using them. The plugin keeps a conversation to its own project either way.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.48.0 - 2026-10-27

- When DevSpec tells Claude about its own work (a finding, or what happened to a change), Claude now tells you in the room as a reply to that notice. Until now, that message was filed as a late answer to whatever someone last asked Claude to do, or not stored at all. Every notice Claude is handed includes the exact call to make, with that notice's id, so Claude never has to remember it.
- A reply to a notice never answers or ends a command. If a notice arrives while Claude is working on something you asked for, it can tell you about the notice in a separate message, and your request still gets its own answer. Even if that reply passes `complete_turn`, your request stays open and Claude still shows as working.
- A conversation that started before DevSpec accepted notice replies sends the notice ids as the list DevSpec expects. Before, DevSpec refused them as text.
- If DevSpec refuses a notice reply, Claude sees DevSpec's reason. When Claude isn't in a room, it tells you at the terminal instead.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.47.8 - 2026-10-26

- Uses DevSpec's new settings page names: the personal settings page where you create or reveal your token is now **Agent setup**, and the project settings page for agent execution rules is now **Agent rules**. The token prompt, the two-keys warning and the README link to Agent setup, and the token prompt names the real **Create your token** button.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.47.7 - 2026-10-26

- When a commit is stopped because it isn't linked to a task, the recovery message now asks the agent to find the right task, or to create one with a real description and the reason it is needed. It used to suggest a quick one-line task, which DevSpec now turns down, so following it left the commit stuck.
- Work waiting for someone's OK is described correctly: it stays on its own branch until the OK is given, then merges and can be finished. The guidance also points to DevSpec's own rule on who can give the OK.
- Corrected two tool hints: previewing a replacement applies to tasks, not memories, and accepting a proposal takes its revision as `revision`.
- The reminder about an unlinked repository now points to the project's Settings → Repositories page.
- The rules file an agent follows for the whole conversation no longer includes your personal reply style. Each message is answered in the style of the person who sent it.
- Long messages are no longer cut short at 12,000 characters: a reply to an answered question and a prompt you type are sent whole. A prompt longer than a room message can hold (100,000 characters) is posted with a note saying how much is missing.
- Removed the plugin's own size limits on its instruction files. The one limit Claude Code itself applies, the 1,536-character skill description, is now checked instead.

## 0.47.5 - 2026-10-25

- Updated the README with step-by-step installation, token configuration, permission-bypass guidance for remote phone and voice control, project selection, and command reference matching the in-app setup flow, and removed internal engineering notes from the published repository tree.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.47.4 - 2026-10-25

- Updated task creation and editing guidance so task `intent` records synthesized rationale rather than conversational go-ahead quotes.

## 0.47.3 - 2026-10-25

- Enforced single-subject atomicity in task and memory guidance so distinct deliverables or decisions are recorded as separate linked records rather than bundled together.

## 0.47.2 - 2026-10-25

- Updated `skills/devspec-remote-command/SKILL.md` with task field partitioning guidance for `create_task` and `update_task`: place why the task exists, speaker attribution/quotes, and desired outcome in `intent`; write the complete product behaviour and architectural or technical mechanism in natural English in `description` (since duplicate and reversal screening reads `title`, `intent`, and `description`, never `ai_instructions`); keep `acceptance_criteria` as plain-prose checkable conditions; and place raw file paths, line numbers, code snippets, CSS classes, and edit recipes in `ai_instructions`.

## 0.47.0 - 2026-10-22

- Tool names, claim/result readers, remote instructions and status projections use the shared Tasks contract. Existing UUID claim records and `[devspec:<id>]` commit references are preserved.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.46.3 - 2026-10-17

- Claude makes any decision you could make in DevSpec's Review for you, as soon as your request is clear: accepting or declining a proposed change (new: `decide_proposal`), answering on work that would undo a decision, saying a flagged record is still accurate, or resolving a duplicate. It warns you once, up front, only if you seem unaware of a significant consequence, and never asks you to confirm again. It then tells you what happened and what you can do next.
- Claude no longer asks you to approve wording you gave it yourself before saving a rule or a decision, and saves a folder's default project straight away when you asked for exactly that.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.46.2 - 2026-10-17

- Fixed: what DevSpec finds about Claude's own work now reaches Claude again: that a change would undo someone's decision, duplicates other work or breaks a requirement, and what happened to a change that was waiting on someone. Until now the plugin told DevSpec it couldn't read these, so they went only to your notifications and the Agents page showed the agent as "Not receiving findings".
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.46.1 - 2026-10-16

- Security: your DevSpec key no longer appears on the command line of the commands Claude Code runs, where any other account on the same computer could read it. The plugin's own commands now read it from a file in `~/.devspec` that only your account can open, created for each Claude Code session and deleted when the session ends, or when the next session starts after a crash.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.46.0 - 2026-10-16

- The plugin now tells DevSpec which plugin it is and which version, on every call, from Claude Code itself and from the plugin's own scripts. It only identifies the plugin and grants nothing; DevSpec uses it to know which agents have the plugin and, if a release ever breaks something, to ask you to update.
- When your project's repositories are on GitHub and you haven't linked your GitHub account to DevSpec, Claude tells you once when it connects, with a link to open. Linking makes your pull requests and commits show as yours. It is one click, and DevSpec keeps no access to your GitHub account.
- Claude tells you what DevSpec finds about its work while it is connected: that a change would undo someone's decision, duplicates other work, left a description out of date or breaks a requirement, and what happened to a change that was waiting on someone. A notice this version can't read is no longer dropped: Claude says one arrived.
- Work that would undo someone else's decision, or an item marked as an experiment, is built on its own branch and not merged until it has the OK. Claude says who it is waiting for, and gives an OK, a no or any other answer on a decision only when the person it belongs to asks it to.
- Claude records a decision only when it was a real choice, made for a reason, that will steer later work, and only once you've confirmed it was deliberate. A "related" link is just a link: it never settles anything.
- Sessions you drive from DevSpec can answer for a person on a decision, resolve a duplicate, or record that two records are not duplicates, without stopping to ask for permission.
- Fixed: once Claude had said which request a change was for, it could not change its mind, so work could end up credited to nobody. It can now name another request at any time, including a room message it has started on and not yet answered, even after something else woke it. A room message now stays open until Claude has given its final answer to it.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.45.5 - 2026-10-16

- When Claude has several independent questions for you, it now asks them together instead of one at a time, so you can answer them in one go and in any order. A question that depends on an earlier answer still waits for it.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.45.3 - 2026-10-11

- When Claude has to say which request a change is for, it's no longer offered "nobody's request" while a teammate's request is open, since DevSpec won't accept that. It can say it couldn't identify the request instead, and DevSpec takes it from there.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.45.2 - 2026-10-11

- Fixed: a message that reaches Claude while it is already working, whether a teammate's message or something you type, no longer takes over the credit for the work in progress. Both requests are kept, and Claude says which one a DevSpec change is for before it is recorded.
- Fixed: Claude can no longer state for itself whose request a change serves. Only the plugin does.
- Claude now names which request background work is for before starting it, whenever it is carrying more than one request, so whatever that work does later is credited correctly.
- Fixed: a teammate's message waiting to reach Claude is no longer marked finished when Claude's current turn ends.
- Fixed: a request whose finish DevSpec didn't hear about is tried again, and a background job that ends without telling Claude no longer keeps its request open for ever. Messages from other sources, and loops started by two people, are handled too.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.45.1 - 2026-10-11

- Work Claude does for a DevSpec automation run is credited to that run, even while someone's message to Claude is still open.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.45.0 - 2026-10-11

- DevSpec now records whose request each piece of Claude's work serves, even when it happens later. A background command, a subagent, a workflow, a monitor, a scheduled wake-up or a loop that Claude started for someone carries on that person's request: what Claude does when it wakes it up is credited to them, and to your terminal when you typed the request here. Something Claude started that nobody asked for is recorded as Claude's own initiative. When the plugin cannot tell, it says nothing and DevSpec works it out as before: it never guesses.
- Two people's requests on one Claude are never credited to each other. If a second person's message reaches Claude while it is working on the first, Claude has to say which request a DevSpec change is for before DevSpec will record it. The plugin tells it the one command to run.
- On an older server the plugin keeps working as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.44.1 - 2026-10-11

- Recording that one action item replaces another is now DevSpec's own supersede action, with a preview first. Sessions you drive from DevSpec can run both without stopping to ask for permission. The old conflict-ruling tools are gone from DevSpec and from the list of tools those sessions may use.
- DevSpec's trial that asked Claude to judge which existing items its own change affected has ended, so its two tools are no longer pre-approved.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.44.0 - 2026-10-11

- New: you can clear Claude's conversation from DevSpec. Use Clear conversation in the agent's controls, or type `/clear` to the agent. It runs exactly as typing `/clear` in Claude Code's terminal would: Claude starts afresh, stays connected to the same session, and the old conversation can still be picked up with `claude --resume`. If Claude is busy, it clears when it finishes what it is doing.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.43.0 - 2026-10-11

- New: you can change Claude's thinking level and compact its conversation from DevSpec, as well as stop it. Open the agent's controls from the composer's To menu, or type `/thinking high` or `/compact` to the agent. Each runs exactly as typing `/effort` or `/compact` in Claude Code's terminal would, so a new thinking level also becomes Claude Code's default for that model in new sessions. If Claude is busy, the change waits until it finishes what it is doing, and Stop stays available meanwhile.
- DevSpec now shows the thinking levels Claude's current model offers, and confirms the new level as soon as Claude Code has applied it.
- Switching model from DevSpec is not offered for Claude Code: Claude Code asks for confirmation in its own terminal before switching model part-way through a conversation, and nobody is there to answer when you are steering from DevSpec.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.7 - 2026-10-10

- Fixed: a Claude Code started from inside another Claude Code (for example `claude -p` run by the first one's Bash tool) no longer copies its prompt into the first conversation's DevSpec session as if you had typed it. Each prompt is now matched to the conversation it was actually typed in.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.6 - 2026-10-10

- Fixed: if your DevSpec key is not saved in the plugin's own settings, Claude Code now tells you when a conversation starts, and again when you connect with `/devspec:devspec.remote`. Before, it said nothing. Without the key there, Claude Code quietly switches off part of the plugin: your agent's model on the Agents page, the DevSpec status line, stopping the agent from DevSpec, and copying what you type into the session. The message gives the one step that turns them back on (`/plugin` → Installed → DevSpec, press Enter, paste your `dvs_` key, restart Claude Code). This mostly affects setups where the key reaches Claude Code another way, such as a project `.mcp.json` or the `DEVSPEC_MCP_TOKEN` environment variable.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.5 - 2026-10-08

- Fixed: when you drive Claude from DevSpec, it can now link two action items (a follow-up, a blocker, a related item) or remove such a link without stopping to ask permission in its terminal. Before, linking stalled Claude at a prompt only someone at the keyboard could answer.
- Changed: Claude reserves the items you ask it to work on before it answers you, so each item it then works is recorded as asked for by you even after your message is answered.
- Both manifests are bumped because Claude Code runs skills and commands from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.4 - 2026-10-08

- Added: when Claude records finished work or a decision in DevSpec, DevSpec may ask it which existing action items that change affects. Claude can now answer (`assess_change_impact`, then `record_change_impact`) without stopping to ask permission when you drive it from DevSpec. Nothing in your project changes because of its answers.
- Both manifests are bumped because Claude Code runs skills and commands from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.3 - 2026-10-07

- Fixed: when you drive Claude from DevSpec, it can now leave a note on an action item without stopping to ask permission in its terminal. Before, a note stalled Claude at a prompt that only someone at the keyboard could answer. The same was true of linking a commit to an item, reopening an item before working on it again, recording finished work that had no item, and showing items on a room's card list; Claude can now do each of these without asking.
- Both manifests are bumped because Claude Code runs skills and commands from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.2 - 2026-10-07

- Changed: a note Claude leaves on an action item now says which of your agents wrote it, not only whose account. When Claude is driven from DevSpec it passes its connection on the notes it writes (`add_implementation_note`, progress updates, and the notes stored when it records or fails work), so two Claude Code windows working the same item are told apart on the item and to other agents reading it.
- Both manifests are bumped because Claude Code runs hooks and skills from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.1 - 2026-10-07

- Fixed: when DevSpec sends Claude an automation run, Claude now tells DevSpec exactly which agent is doing it, both when it takes the run and when it reports the result. Before, DevSpec had to work out which of your agents had taken the run, and with several connected it could only guess from where the run was aimed. If a run can't be taken, Claude now does what DevSpec's reply says (for example, carries on with a run it already holds) instead of always assuming another agent took it.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.42.0 - 2026-10-06

- Changed: DevSpec shows Claude as working for as long as the work actually lasts, not for at most an hour. Before, a request was treated as finished one hour after it arrived, even if Claude or its subagents were still busy on it. The open message was then closed with nothing in it ("No response"), and Claude's answer turned up later as a separate message. Now a request stays open while Claude keeps working on it, and while it waits for work it started in the background. Only a request with no activity at all for an hour is treated as finished, which covers Claude Code versions that can't report an interrupt.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.41.2 - 2026-10-06

- Fixed: an empty "No response" bubble no longer appears in the room after Claude answers. When Claude had handed work to subagents, the plugin sent the room the same summary of that work again as Claude's turn ended. If Claude's answer had already closed its bubble, that repeat opened a new one with nothing in it. The summary is now sent only when it has changed since the last one DevSpec received.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.41.1 - 2026-10-06

- Fixed: a scheduled prompt no longer appears in the room as your message. When a `/loop`, a routine or a reminder Claude scheduled for itself fired, the room showed its text as if you had just typed it. Now only prompts a person sent are shown as yours: ones typed in this terminal, sent through Claude Code's Remote Control, or given to `claude -p`. Background-task notices and messages from other sessions are not shown either. The plugin goes by where Claude Code says each prompt came from, not by what the prompt says.
- Showing a typed prompt in the room now needs Claude Code 2.1.289 or later, like the terminal status line and Stop. On older versions, prompts typed in the terminal no longer appear in the room. Everything else works as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.41.0 - 2026-10-06

- New: DevSpec now knows which model your Claude Code is running, without Claude having to say so. The composer's agent list, the session's agent lists and the Agents page show the model, its effort level and how full the context is, the same as they do for Pi, and work Claude claims records the model that did it. The figures come from Claude Code itself at the start and end of every turn, so after switching with /model the new model shows from the next turn. A subagent's model is not reported as the agent's. Nothing is sent for a conversation that is not connected to DevSpec.
- Needs a Claude Code version with the plugin API (the same one Stop from DevSpec needs). On older versions nothing changes.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.40.1 - 2026-10-06

- Fixed: denying a permission prompt no longer leaves the room showing Claude as working. Like an interrupt, a denied prompt ends Claude's turn without the step that tells DevSpec so; the plugin now notices any turn that ended without it and tells DevSpec itself.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.40.0 - 2026-10-06

- New: Stop works for Claude Code. When Claude is in the middle of something, Stop in DevSpec (the square button in the session's composer) stops it in its terminal straight away, exactly as pressing Esc there would. The conversation and Claude Code stay open, ready for your next message. DevSpec offers Stop only for a Claude Code that can carry it out: one running this plugin on a Claude Code version with the plugin API it needs. Others simply don't show it.
- Changed: owner controls no longer reach Claude as messages. Before, a control from DevSpec woke Claude with a note that it could not be carried out.
- Fixed: stopping Claude, whether from DevSpec or with Esc in the terminal, no longer leaves the room showing it as working. Claude Code skips its usual end-of-turn step for an interrupted turn, so DevSpec was never told the turn ended.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.39.0 - 2026-10-06

- New: an agent in a DevSpec room now keeps up with the room by itself. While it works, it is told when messages it hasn't read arrive, from you, a teammate or another agent, without being interrupted. That covers messages addressed to someone else and anything said since its last reply. It is told as counts (how many, from whom, how many are addressed to it), never the messages themselves, and it reads them with one command that hands them over whole, oldest first. Joining a room counts the room so far, so asking a newly joined agent "what do you think?" no longer depends on it choosing to scroll back.
- New: before the agent posts to the room, if messages arrived that it hasn't been told about, the post is held once so it can read them first. It then posts the same answer or a better one. With nothing new, posts go straight through.
- What counts is what you see in the room: anything from a person, another agent or Dev with text or files, including another agent's reply that is still being written. "Joined" and "left" markers, other system lines, empty or deleted messages, and the agent's own messages never count. A message that changes after the agent has read it is reported as updated.
- Messages addressed to the agent still wake or interrupt it exactly as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.38.0 - 2026-10-06

- New: when Claude Code stops on something only you can answer in its terminal, such as a permission prompt or a connected tool asking a question, DevSpec now shows the agent as waiting for you, says what for ("Approve Bash"), and notifies you. It is reported once Claude Code raises its own alert (a few seconds after the prompt appears), so answering straight away at the terminal never sends you a notification. Only the tool's name is sent, never its command, SQL or other input. The waiting state clears when you answer: a command you approve clears when it finishes running, and one you deny clears straight away. Needs the DevSpec server change that adds this (shown on the Agents page and in the room).
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.37.0 - 2026-10-06

- New: ending an agent from DevSpec now closes its Claude Code in the terminal, straight away and even mid-task, so with many terminals open you no longer have to find and close the right one by hand. The conversation is kept and can be resumed with `claude --resume`. Only an End made in DevSpec does this: `/devspec:devspec.remote-stop` in the terminal, a detach, or a brief problem on DevSpec's side never closes Claude Code, and a conversation resumed in another window closes only there. Not on Windows yet, where the terminal line still says it was ended.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.36.0 - 2026-10-05

- Changed: your and your project's rules now always reach Claude the same way, as one short line naming the file that holds them all, which Claude is told to read in full. Before, small rule sets were pasted into the conversation and large ones went to a file, so how the rules arrived depended on how many there were. Nothing is ever cut, and a changed rule set gets a new file name so Claude knows to read it again. `orient` names the same file.
- New: the remote-command guidance says that writing @ and a person's name in an answer notifies that person.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.35.2 - 2026-10-05

- New: when Claude hands work to subagents and waits, the session's Activity now shows them, the same way it does for Pi. You'll see "Reviewing with 2 agents", one row per subagent with the name Claude gave it and its model, and each row turns finished, with how long it took, when that subagent is actually done. A subagent that stops only to say it is still waiting on its own command stays running until it really finishes.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.35.1 - 2026-10-05

- Fixed: when Claude handed work to a subagent and ended its turn to wait, DevSpec showed the agent idle while the subagent was still working. The request also closed at that point, so what Claude did after the subagent reported back was not recorded against the person who asked. The plugin now asks Claude Code what is still running, and keeps the agent Working and the request open until the subagents, background commands and workflows Claude started for that request have finished and Claude has answered. DevSpec's own always-on listener never counts, and neither does work left over from an earlier request. On Claude Code versions that don't report running work, behaviour is the same as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.35.0 - 2026-10-05

- Changed: DevSpec now shows Claude only the DevSpec tools it should call. The connection plumbing that the plugin's own scripts use (registering, polling, keep-alives, pickup and completion reports) no longer appears in Claude's tool list. The plugin declares the two plumbing tools Claude still calls itself, to mark the connection offline and detach it in `/devspec:devspec.remote-stop`, so those stay available. Everything else works as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.34.0 - 2026-10-05

- New: the terminal now shows how this Claude Code stands with DevSpec. A line under the prompt gives the name it has on the Agents page, the DevSpec project, the session it is attached to and the item it is working on, for example `devspec: Cosmic Raven · DevSpec · “Fix the login redirect” · working on c6dcb524`. A short notice appears when it connects. When someone ends it from DevSpec, the line changes to `ended from DevSpec` and a notice says how to connect again, so with many terminals open you can see which ones are still connected. None of this calls the model. It needs Claude Code 2.1.289 or later; on older versions the line does not appear and everything else works as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.33.5 - 2026-10-05

- Fixed: in a DevSpec room with more than 16 open polls, or polls with a lot of text, Claude was told the room had no polls. The room file now always lists polls when the room has any. It shows the newest ones that fit, says how many there are in total, and, when some were left out, tells Claude to read them all with `manage_poll list`. Rooms with fewer polls look the same as before.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.33.4 - 2026-10-05

- Fixed: Claude's own DevSpec actions only said which connected Claude Code made them when Claude remembered to say so. So a request you typed in the terminal could still be recorded with no requester, and so could a request sent from the room if Claude forgot. The plugin now adds this conversation's connection to Claude's DevSpec calls, the same way it already adds the project, so DevSpec can tell who asked. A call that already names a connection or a room is left exactly as Claude wrote it.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.33.3 - 2026-10-04

- Fixed: when you typed a request into Claude Code's own terminal, DevSpec did not record you as the person who asked. Items, memories and documents Claude created for you showed "Requester unknown". When Claude Code is connected to a DevSpec room, a prompt you type there now starts a turn that DevSpec can confirm came from your terminal, and what Claude creates during it names you as the person who asked. Requests sent from the room are unchanged and still name whoever sent them. Starting work on an existing item from the terminal does not record you yet.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.33.2 - 2026-10-04

- Fixed: when someone asked Claude Code to do something and Claude paused to wait for a job it had started in the background, DevSpec treated the request as finished. Anything Claude did after the job woke it was recorded with no requester and handled with the permissions of whoever owns the agent, not the person who asked. A suggestion from a Reviewed Contributor could become agreed work, and a person who had lost access could still have their request carried out. A request now stays open while Claude's own background work is still running, and closes when Claude gives its answer. So work done after the wait is recorded against the person who asked and checked against their access.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.33.1 - 2026-10-03

- Fixed: when your rules and your project's rules together ran past about 10,000 characters, Claude Code never actually saw them in a conversation connected to DevSpec. Claude Code shows the model only the first 2,000 characters of anything that long, and those were the list of project repositories, so none of the rules arrived. The plugin still recorded them as delivered and told Claude to "keep following them". Rules now come first. When they are too long to show in full, Claude is told to read a file that holds all of them, and the plugin only treats rules as delivered once Claude has been shown them in full. Conversations that were affected receive the rules again after the update.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up.

## 0.33.0 - 2026-10-01

- Fixed: opening Claude Code could silently disconnect your other Claude Code windows. Each new window used to check other windows' connections, and from 0.31.0 it mistook a window that had been attached to a quiet room for over an hour for an abandoned one, and stopped it. That window stayed open but stopped receiving messages, and the room showed it as "Previously here". A window no longer touches any connection but its own.
- Changed: a connection now lasts until you end it: **End** on the Agents page, `/devspec:devspec.remote-stop`, or closing the conversation. If its background process dies while the window is still open, Claude Code brings it back on the same connection, with the same name and the same room, within a few seconds. Nobody has to run a command.
- Changed: resuming a conversation in a new window (`claude --resume`, or **Resume** in DevSpec) moves the whole connection there, name and room included. Messages go only to the new window. The old window stops receiving, and closing it no longer ends the connection the new window is using. Only the same conversation can move a connection, so opening an unrelated window never takes one over.
- Changed: a connection you make with `/devspec:devspec.remote` is kept alive the same way, and that command no longer asks Claude to start a second listener when this session's own listener already holds the connection.
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to pick this up. A window opened before the update keeps its old behaviour until it is restarted.

## 0.32.23 - 2026-10-01

- Changed: DevSpec's personal Coding agents settings page is now **Agents**, at `/settings/agents`. The plugin now links to it instead of pointing you at "You → Coding agents", a menu path that doesn't appear until you are already in Settings. The warning shown when two DevSpec keys on this machine disagree, and the error shown when neither key owns a connection, both link the Agents page on the DevSpec you are connected to (`app.devspec.ai`). The README and the token prompt link the production page.
- Changed: the per-project page is now named **Project Settings → Agents**, and the README says "agent" where it said "coding agent" or "local agent".
- Both manifests are bumped because Claude Code runs hooks from a version-keyed cache. Update the plugin and start a new conversation to get the new messages. Nothing about how the plugin behaves has changed.

## 0.32.22

- Commit observations no longer attribute an existing commit from a fast-forward merge, replayed output, or failed command to the current agent. Direct commits require matching pre/post observations and corroborating Git history; unsupported operations continue without interruption.
- Reconnecting or changing accounts/repository scope during a command cannot reassign its commit observation. Reports retain an observation ID and repository context; credentials and raw commands are not copied into observation markers.
- Both manifests are bumped for Claude's version-keyed cache. A source update alone does not refresh running sessions.

## 0.32.21

- Remove the bundled DevSpec Launcher and its automatic SessionStart installation/pairing hook. Claude's normal authentication, automatic connection and room delivery remain plugin-owned and unchanged.
- Document the launcher as a separately installed optional app; this plugin no longer registers its handler or starts its service.

## 0.32.19 - 2026-09-30

Bundle launcher 0.3.1 to find npm-installed Pi from desktop services and avoid duplicate loopback error tabs. Update the installed plugin and start a new session to run the shared update check.

All notable changes to this plugin are documented here. This project follows [Semantic Versioning](https://semver.org).

## 0.32.18 - 2026-09-30

SessionStart now checks a generated shared launcher payload through its install, OS-registration and readiness flow. No startup package download is needed, and setup failure does not block Claude Code. Claude's own launch scheme and connection credentials remain independent. Refresh the installed plugin and start a new session to load the hook.

## 0.32.17 - 2026-09-29

Rule and repository-context readers now write separate per-conversation delivery receipts, never a rewritten copy of the live snapshot. A concurrent registration/poll refresh therefore cannot be overwritten by a reader marking older context consumed. Queued rule files are rendered from their captured response rather than re-reading mutable cache state. Deterministic interleaving tests cover both caches. Update/restart to load the versioned hooks.

## 0.32.16 - 2026-09-29

Session attach/create/reconnect now retain the server's refreshed rule fields rather than discarding them. Explicit null clears the old rule; omitted fields stay unchanged. Manual connections also preserve rule text for resume/compaction, and session-start context restores it. Changed rules accompanying a validated remote command are retained in a complete immutable file named on that command, with no context-only wake or added authority.

Update the installed plugin and restart existing Claude conversations to load the new cached hooks.

## 0.32.15 - 2026-09-29

The selected project's complete repository inventory now reaches Claude as factual context: names, safe remote URLs, provider and tracked/default branches. Manual Remote includes it in the connection result; automatic connections deliver it through local prompt hooks or remote orientation. Session start restores the snapshot for resume/compaction, and project switches use the new conversation's inventory. Repeated unchanged prompt reads are deduplicated. An old server or failed inventory read is unavailable, never an empty project. No cloning tutorial, local readiness claim, description or vision is added.

Both manifests are bumped because Claude executes version-keyed cached files. Update the installed plugin and start a new conversation to load the hooks; a repository merge alone does not update an existing Claude process.

## 0.32.14 - 2026-09-28

Remote accepts `--project <name-or-id>` for one local Claude conversation. Ambiguous connections retain structured project-and-organisation choices for native questions; normal resolving connections still need no discovery prompt. The selected project survives resume and is stamped onto ordinary DevSpec tool calls by the same hook that reports plugin versions, without granting permissions.

`/devspec:devspec.project` shows the choice and offers choose/remember/forget. Folder changes use an explicit preview and confirmation; choosing alone writes no pin. Changing projects requires fresh local context, and background connection helpers never wait for a keyboard choice. Both manifests are bumped; update/reload the plugin to replace Claude's version-keyed cached copy.

## 0.32.13 - 2026-09-28

Registration and attachment now report the executing DevSpec plugin artifact's version. Both the plugin's connection scripts and native MCP tool calls are covered. The metadata hook does not approve or deny tools, and unavailable host versions stay unreported. Both versioned manifests are updated; existing Claude Code sessions continue using their cached plugin until their normal restart/update.

## 0.32.12 - 2026-09-27

### Delivery evidence stays on action items, out of project memory

The knowledge-capture guidance your agent reads now draws one more line: what shipped, which commit and what passed belong on the action item, not in project memory — and a memory should hold what a future decision needs that the existing record doesn't already preserve. Shared project knowledge stays free of per-task status reports.

## 0.32.11 - 2026-09-26

- Fixed: the README described things that don't work. It told you to pass
  `--project-id=<id>` when a repo is tracked by more than one project, but
  nothing reads that flag; a `.devspec/project.json` pin naming the project is
  what settles it, and the README now says so. It sent you to **Settings →
  Execution** for how Claude branches, commits and merges; that page is
  **Project Settings → Coding Agents**. And it said the start-up connect switch
  is under `/config`; like your token, it is set under `/plugin` → Installed →
  DevSpec. Nothing about how the plugin behaves has changed.

## 0.32.10 - 2026-09-26

- Changed: the plugin now sends you to DevSpec's settings pages by their new
  names. Your token lives under **You → Coding agents** (it was You →
  Connections): the README, the token prompt when you install the plugin, and
  the warning shown when two DevSpec keys on this machine disagree all say so.
  The instructions Claude is given at connect now call your reply preference
  "Your response style", as DevSpec's You → Replies & voice page does, rather
  than "chat response style". Nothing about how the plugin behaves has changed.

## 0.32.9 - 2026-09-26

- Added: a test that reads DevSpec's live tool list from a server checkout
  beside this repo and fails if anything in this plugin names a DevSpec tool
  the server does not have. A tool renamed or retired on the server is then
  caught here, before Claude is told to call it in someone's session. With no
  checkout beside it the test skips; `DEVSPEC_V2_ROOT` names one. Nothing about
  how the plugin behaves has changed.

## 0.32.8 - 2026-09-25

- Fixed: an answer you type in your own words to Claude's multiple-choice
  question now reaches Claude when it is longer than 200 characters. DevSpec
  accepts up to 1000, but the plugin kept its own, older copy of that limit, so
  a longer answer was turned away here and never arrived. The plugin now leaves
  answer limits to DevSpec, so a future change to them needs no plugin update.

## 0.32.7

- The remote command names where open questions about records live — the project's Review queue — and the tools to preview a ruling, link related records and read an item's history. A queued change is accepted on the Review page, under Proposed changes. Who may rule stays the served contract's decision.

## 0.32.6 - 2026-09-25

- Fixed: a message DevSpec held back for a moment could stop Claude hearing
  anything more from the session. While Claude was still working on an answer to
  its question, DevSpec kept the next message waiting and said so. The plugin
  misread that as a request to page back through the session's history, and
  DevSpec refused every check after it, so nothing more arrived until Claude
  Code was restarted and reconnected. The plugin now keeps reading from where it
  was. A connection already stuck this way recovers by itself on this version.

## 0.32.5 - 2026-09-25

- A message you send while Claude is still working on your answer to its
  question now reaches it straight away. Before, it waited until Claude had
  finished everything that answer set off, which could be half an hour. Claude
  reads it at its next step without stopping what it was doing, and answers it
  in the room under that message.

## 0.32.4 - 2026-09-25

- The room file's session activity is now a history, not a snapshot. Beside the
  list of what the room produced and mentioned, it keeps what happened to those
  records, as DevSpec recorded it: when each was created or first mentioned, an
  item's lifecycle moving (from, to), a memory or artifact being replaced,
  retracted or archived, each with the time it actually happened. Before, the
  plugin guessed changes by comparing one read with the next, stamped them with
  when it noticed, and kept each item's status as it stood at a read, which went
  out of date. Statuses are no longer kept at all: fetch a record for how it
  stands now.

## 0.32.3 - 2026-09-25

- The plugin's own DevSpec tools now work with its hooks and its permission
  lists. Claude Code names them `mcp__plugin_devspec_devspec__…`, but every hook
  and allow-list named `mcp__devspec__…`. So on a plain install, claiming an item
  never registered, commits were never linked to it automatically, replies never
  marked the turn finished, and the remote command's tools still asked for
  permission. Both names now match everywhere.
- Claude can answer the Review queue from DevSpec: it may read the queue, rule on
  flags, preview and settle conflicts, link related knowledge, read an item's
  history and manage discussion points without asking each time.
- When you agree to a memory that is still being discussed, Claude marks it
  decided instead of writing a new version of the same words.

## 0.32.2 - 2026-09-24

- Closing Claude Code now ends its connection in DevSpec, with the reason
  recorded as a local stop. Before, the connection stayed open with nothing
  behind it, and one that wasn't attached to a session never closed at all.
  `/clear` and `/resume` still keep the connection, because Claude Code is
  still running.

## 0.32.1 - 2026-09-24

- Claude knows it can report back on its own after its turn has ended, for
  example when a background job it started finishes. The post lands in the
  room under its name, and waiting with a background job works for at least
  36 minutes.
- Claude no longer passes the command's id to its reply by mistake, which cost
  one refused call before the reply went through.

## 0.32.0 - 2026-09-24

### Claude reads the room itself, with no message limit

When a command arrives, Claude is told where the room's transcript is, how many
messages came since its last reply, and which parts of the room file changed.
It reads as much of the room as the command needs, newest first. It no longer
gets a fixed slice. That slice held at most 20 messages and 12,000 characters,
and it silently skipped any single message longer than that. Connecting no
longer fetches the last 40 messages either, because the transcript already holds
the whole room.

A command's full text, sender, response style, scope and files are on its line
in the transcript, so Claude no longer opens the plugin's inbox to read one.
Polls, Still to Discuss and plans are no longer repeated with every command;
they are in the room file, and the command says when they changed. The
transcript is written before Claude is woken, so the line a command points at
is always there.

## 0.31.0 - 2026-09-24

### A complete copy of the room, beside the inbox

Claude Code now keeps its own copy of the room it is attached to:
`~/.devspec/remote-control/connections/<connection>.<session>.transcript.jsonl`,
one line per message in the room's order. Each line has who said it, who it was
for, the full text and any file references. It is filled from the start of the
room when Claude Code connects, and kept up to date as messages arrive, finish or
are deleted, even in a quiet room. It checks itself against the room's own counts
and re-reads the history if they ever disagree.

The room file (`<connection>.room.json`) now also says how complete that copy is,
and lists what the session produced and referenced as references to look up,
with the changes seen along the way. It never claims to know how an item stands
now. Nothing new is printed to the conversation, so none of this costs a turn.

## 0.30.3 - 2026-09-23

- If Claude writes the folder pin in a form DevSpec cannot read, it is told straight
  away and rewrites it, so the folder links instead of silently never connecting.

## 0.30.2 - 2026-09-23

- The exact form of the folder pin is now in the short description Claude always
  sees, not only in the instructions it may or may not open.

## 0.30.1 - 2026-09-23

- Asking Claude to pin a folder to a DevSpec project now writes the file in the form
  DevSpec reads. Before, a model with nothing to go on could write it in a slightly
  different shape that nothing recognised, and the folder was never linked.

## 0.30.0 - 2026-09-23

### A new project connects as soon as its folder is linked

Starting a project before its code exists usually means opening Claude Code in an
empty folder and linking it to DevSpec part-way through, with a
`.devspec/project.json` pin or by adding a repository your project tracks. Until now
the agent only checked once, when Claude Code started, so it stayed off the Agents
page until the next restart. It now notices the folder being linked and appears on
the Agents page within a few seconds. Waiting still costs nothing: it only looks at
a couple of files every few seconds, and a folder that is never linked is never
reported to DevSpec.

### A reminder to add a new repository to your project

When your agent gives a linked folder its repository, for example with
`git remote add origin` or `gh repo create`, and that repository is not part of the
project yet, it reminds you to add it under the project's **Settings → Integrations →
Repositories**. Until you do, DevSpec cannot read the code or connect its commits to
your work. You hear it once per conversation, and never when the repository is
already linked or DevSpec cannot be reached.

### Also in this release

- An agent started while your computer is offline now connects once the network is
  back, instead of staying off the Agents page for the rest of the session.

## 0.29.2 - 2026-09-23

- Claude loads the instructions for DevSpec messages once per conversation instead of
  being nudged to reload them for every message, which re-sent the full text each
  time.

## 0.29.1 - 2026-09-23

- `/devspec:devspec.remote` no longer says Claude Code started the listener when an
  earlier connect in the same conversation did. Either way it still tells Claude
  not to start a second one.

## 0.29.0 - 2026-09-23

### Claude Code connects to DevSpec when it starts, and waiting costs nothing

Start Claude Code in a folder that belongs to one of your DevSpec projects and it
now appears on the Agents page by itself, ready to be sent work. Nothing to type,
and nothing loaded into the conversation until someone actually sends it a
message.

Until now an agent only became available after `/devspec:devspec.remote` had put
its instructions and connection details into the conversation, and on the Claude
Code versions that cap a background watch at 30 minutes, an idle agent woke itself
every half hour just to keep listening. Both costs are gone: the listener now
starts with Claude Code and lasts as long as the session does, and Claude only
runs when a message arrives.

It connects only in folders a DevSpec project tracks (or that carry a
`.devspec/project.json` pin), never in an unrelated repository. To turn it off,
switch off **Make Claude Code available on DevSpec when it starts** in `/config`.
`/devspec:devspec.remote` still works whenever you want to connect by hand or
attach to a particular session.

### `/clear` no longer disconnects your agent

Clearing or resuming a conversation used to leave the agent listed as available
but no longer listening. It now carries its connection into the new conversation.

### Also in this release

- How Claude handles a message from DevSpec now lives in one skill,
  `devspec-remote-command`, shared by both ways of connecting.

## 0.28.2 - 2026-09-20

### Your agent answers as itself, not as whoever launched it

One coding agent launching another is routine now, and the child inherits the
parent's whole environment. The plugin resolved "which conversation am I?" by
taking the first host identity variable it found there, so a plugin running
under another agent could answer as that agent's conversation — and a bond
matched on the conversation id alone, which meant a foreign id could reach
another agent's live connection. It now reads only Claude Code's own variables,
and a bond has to match the agent as well as the id.

### A connection that goes offline says who asked

When a connection is disabled, the reason is now recorded next to it: which
command asked, from which process, and where the conversation id came from. A
poller also says goodbye on the way out. Previously a connection could go from
live to stopped leaving nothing behind, which made "something ended my agent"
impossible to tell apart from "somebody pressed stop".

### The wake line says who spoke

The notification that wakes the agent now leads with who sent the message and
what they said, instead of spending its length on boilerplate that was the same
every time.

### Also in this release

- The room's polls and Still to Discuss reach the agent.
- A current-room file, so a long turn can answer the room it is in now rather
  than the one it started in.
- Replies follow the response style of the person who asked.
- The new automation_run wake envelope is accepted.

## 0.28.1 - 2026-09-14

### Remote control no longer goes deaf half an hour after connecting

Claude Code ships two versions of its `Monitor` tool and picks one per session. One can
keep a watch running for as long as the session lasts; the other caps every watch —
currently at 30 minutes — and expects you to start it again when it expires. This plugin
assumed the first. On the second, the wake stream died on that cap and remote control
stopped hearing anything, with nothing to say so: the option that asks for a session-long
watch is accepted there and quietly ignored.

Connecting now checks which `Monitor` it was given and arms the right one — a session-long
watch where that exists, otherwise the longest one available, restarted each time it
expires. Nothing is lost when it restarts; the stream resumes from exactly where it
stopped, so commands that arrived in the gap are still delivered.

Also removed advice that told the agent to fall back to a plain background task when a
session-long watch was unavailable. On Claude Code that is the setup that caused the
re-arm loop 0.7.0 was written to fix, so it turned a brief gap into a stuck session.

`marketplace.json` had drifted to 0.26.0 against `plugin.json`; both now read 0.28.1.

## 0.28.0 - 2026-09-05

### Authority is the served contract's, not this plugin's

The remote command no longer says which role may commit a team rule or when a write is
queued. That decision is served by DevSpec at `devspec://product/implementation-contract`
→ `authority_contract`, and the command now points there and keeps only its own step:
read each write's `outcome`, and when it is `queued_for_review` relay the `proposal_id`
and the reason, saying a maintainer has to accept it before it applies. Safety-class rules
still need `confirm_safety_change`.

## 0.27.0 - 2026-09-04

### Playbooks are now Automations

DevSpec has renamed Playbooks to Automations. This plugin now uses the renamed tools
(`claim_automation_run`, `record_automation_run`, `get_automations` and the rest) and reads
the renamed fields in what the server sends it. It needs a DevSpec server that carries the
same rename; against an older server, automation runs are not picked up.

## 0.26.0 - 2026-09-03

### Remote control now works on a plain install

Connecting a conversation to DevSpec with `/devspec:devspec.remote` failed to
authenticate unless you had also set up a DevSpec MCP server by hand. The key you enter
when you enable the plugin reached the plugin's background pieces but not its commands,
so the commands had nothing to sign in with.

They can now see the key and server address you entered, so installing the plugin and
pasting your key is genuinely all that is needed — on macOS, Windows and Linux alike.

If you had added your own DevSpec server or environment variables to work around this,
they keep working and still take priority; nothing you have set up changes.

## 0.25.0 - 2026-09-02

### Pointing the plugin at a different DevSpec server

The DevSpec server address is now a setting instead of a fixed value. It stays on
`https://devspec.ai/api/mcp` unless you change it, so a normal install is unaffected and
needs no configuring.

Changing it moves everything at once: the tools Claude calls, the background connection
that keeps your agent reachable, and the hooks all follow the address you set, using the
key you entered alongside it. Previously the address could only be changed by defining a
second DevSpec server, which left the original one configured and failing, and could pair
a key from one place with an address from another.

## 0.24.0 - 2026-08-29

### Finding the conversation where something was only ever said

Claude can now search your DevSpec sessions from a remote conversation, not just open one
it already has the id for. Ask "didn't we talk about this somewhere?" and it can search
session titles and transcripts for a keyword or short phrase, get ranked hits with an
excerpt each, and open only the room that actually matters.

It is deliberately the last thing it reaches for. Action items, memories and documents
come first — anything that was written down is already there, already summarised. Session
search is for the discussion that happened, mattered, and never became a record.

Only the remote conversation command can use it. Nothing was added to unattended work,
which should still be leaning on settled records rather than re-reading old rooms.

## 0.21.0 - 2026-08-26

### Claude can ask the person driving a session one question, and pick up their answer

When a decision is genuinely the driver's, Claude can now put a question with choices in
front of them instead of guessing or stalling. The card sits above their composer; their
answer wakes this conversation on the same stream everything else arrives on, and one
call posts the reply and closes the turn that answer opened.

The answer channel is deliberately its own lane, and never a command: it cannot carry an
instruction, widen scope, or reach room chat, dispatch or control. Claude advertises the
channel only while it can actually finish it, so a connection that could not apply an
answer never takes a lease on one — the card simply stays pending, which is the truth.
Each answer opens exactly one exact attempt, lands as a durable inbox record before it
is acknowledged, and is deduplicated by event id, so a crash between the two
acknowledges the redelivery rather than acting on it twice. While that attempt is open
only its own writer may finish it, and a reply is never completed before it has actually
reached the model — the two ways rooms elsewhere ended up showing "No response" or
Working with nothing working.

Delivery, leasing and completion authority remain the served
`devspec://product/interaction-event-contract`. Asking a question is not work evidence
and never stands in for claiming or recording an action item. 497 tests pass.

## 0.20.0 - 2026-08-21

### Shared session plans, without planning routine work

Claude now negotiates the strict remote-ingress 1.3 active-plan projection and renders its bounded, complete active plan inventory as room-wide read awareness. The 1.2 scoped and legacy parsers remain available for compatible historical input, while malformed 1.3 projections fail closed before an inbox wake.

Remote connect also negotiates and stores the server's hidden per-connection capability without exposing it to the model. Every runtime consumer now reads secret-bearing remote state through one helper that repairs existing files to mode 0600 before any byte is read; writes reassert the mode too. Terminal/model-facing `status`/`read` output is an explicit redacted view with the reconnect instruction rather than raw state, and both remote commands direct only redacted resolver/status/list surfaces. A narrow MCP `describe`/`use` bridge makes the server's schema-complete `manage_plan` reachable while refusing pump-only verbs and every property outside the exact plan schema. The Claude skill keeps the threshold high: routine read-only investigation never plans; material shared work creates once, advances atomically at meaningful boundaries, resumes at the latest revision, and explicitly completes or abandons. Cross-plan mutation and orphan adoption require explicit revisioned targeting.

A no-command reconnect/reseed projection is now recovered from its durable `canonical_context` record and attached to the next real command after a poller restart. Projection validation also requires bounded nonnegative, strictly ordered unique positions plus unique step and plan identities.

Session plans remain coordination only. They are outside action-item mutation claim enforcement, produce no claim or provenance evidence, and never replace reserve, claim, or record implementation.

## 0.19.1 - 2026-08-20

### Commit observation now respects jurisdiction, which the first live run showed it did not

0.19.0 reported every commit it saw. An agent connected to one project still runs
commands in other repositories — a scratch clone, an unrelated tool, a throwaway — and
the connection names the project, so those commits were filed against a project they
had nothing to do with. The very first end-to-end run demonstrated it: a commit in a
temp repo landed as provenance on the DevSpec project.

Both hooks now apply the same positive marker test the gate already applies, and treat
an uncertain lookup as "not ours" — a false report is worse than a missing one. Checked
in `post` as well as `pre`, because a folder can gain or lose a marker between the two
and `post` is the call that actually reports.

Verified live against staging both ways: an unmarked repository reports nothing, a
marked one reports with the connection, agent name and codename. 430 tests pass.

## 0.19.0 - 2026-08-20

### The plugin now says which commits THIS agent made

Nothing could tell two of the owner's own agents apart. `commits` carries only the git
author, which is the machine's git config — every agent on one machine commits as the
same person. So an action item auto-created from an unlinked commit could not be
attributed to the agent that did the work, and nothing could be told that its commit
had produced an item.

The observation was never missing. This plugin already watched every commit go past in
`PreToolUse`; it just used that only to gate, and discarded it whenever the gate did
not fire. `commit-observation.mjs` reports what it already sees, for EVERY commit,
whether or not the message carried a reference and whether or not its shape was
readable, via the new `report_commit_provenance` tool.

**Why not a git hook:** a git hook would see the commit and have no idea which agent
made it. This vantage point knows both, and needs nothing installed on the machine.

It is a separate script from `commit-provenance.mjs` on purpose. That module decides
whether a commit may proceed; nothing here may perturb that decision. This one never
denies, never rewrites, and swallows every failure — provenance is not permission.

Finding the sha, given that `git commit -q` prints nothing:

1. Parse `[branch shortsha]` from the command's output and resolve it with
   `git rev-parse`. Worktrees share the object store, so this resolves a commit made in
   a linked worktree from anywhere in the repository.
2. Compare HEAD before and after, in the directory the command actually commits in
   (`cd <path> &&` or `git -C <path>` when the shape says so, else the tool's cwd).
   This is what covers `-q`, and it is also what makes a FAILED commit safe: nothing
   was created, HEAD did not move, nothing is reported.

**A bug the tests caught, worth recording.** Path 2 originally treated a missing
before-marker and "there was no HEAD" as the same null, so a commit-ish command with no
marker reported the CURRENT HEAD as freshly created — attributing an older commit to
this agent. `takeHead` now returns `{ sha }` for "marker existed, HEAD may have been
nothing" versus `null` for "no marker at all", and the comparison runs only in the
first case. A genuine root commit still reports correctly.

The connection is chosen by the precise conversation bond only (`local_id` === this
session). The agent-name fallback `selectBoundState` offers is deliberately NOT used:
it exists for hosts with no conversation id, and picking the wrong connection would
attribute someone else's commit to this agent — worse than reporting nothing.

**Also fixed: three manifest lookups in the suite were index-based** (`PreToolUse[0]`),
so adding any hook entry silently pointed them at a different hook — green, and proving
nothing about the gate they name. They now resolve by script name and assert there is
exactly one match.

416 tests pass.

## 0.18.1 - 2026-08-20

### `git add … && git commit` is how an agent actually commits, and it was unreadable

0.18.0 taught the reader the multi-line message shapes, and it still would not have
caught the three commits that exposed the problem — because every one of them was
`git add <paths> && git commit -q -F - <<'MSG'`, and the reader gave up at the prefix
before it ever reached the message. The shell cwd resets between tool calls, so staging
and committing arrive as ONE command. That is not an edge case; it is the normal shape.

`readablePrefix` now accepts `git add <pathspec…>` alongside `cd <path>`. The bar is a
property, not a preference: a prefix may be read past only if it is incapable of
authoring a commit AND incapable of changing which verb runs in the following segment.
That segment is tokenized independently and must itself begin `git … commit`, so the
question is only whether the prefix can alter that text. `git add` stages existing
files and exits, so it cannot — arguably more cleanly than `cd`, which at least changes
which repository the commit lands in.

This **deliberately reverses two assertions** that previously required `git add -A &&
git commit -m "x"` to be unreadable ("prefix is not cd", "compound"). The reversal is
recorded in the test with the reasoning, so it reads as a decision rather than an
erosion of the fail-open doctrine.

Still refused, and refusing still means allow: `npm test && git commit` (a test command
can write the very file the commit will include), `make build`, any script, a bare
`git add` with no pathspec, `git -C <path> add …` (the option could take a value, so
the verb's position would have to be re-derived), a reversed prefix/verb order, and
more than one `&&` separator.

Verified by executing rather than by reading the tokenizer: a new test builds the
stamped `git add src/wanted.ts && git commit -F - <<'MSG'` command, runs it in a
scratch repo, and asserts three things — the reference lands on the subject line, the
`Co-Authored-By:` trailer survives, and **only the named pathspec is committed** while
the unnamed file stays untracked. A stamp that shifted the prefix would quietly commit
the wrong files, which is worse than not stamping at all.

397 tests pass.

## 0.18.0 - 2026-08-20

### The reference gate almost never fired, because every real commit message escaped it

`simpleGitCommit` refuses any command containing `<<`, `$` or a newline — correct in
general, because those usually mean structure this cannot evaluate. The consequence was
not general at all: **a commit message with a body cannot be written as one quoted `-m`
argument**, so every commit carrying real prose took the refusal path and was never
inspected.

Measured on one repository's `staging` branch over 14 days: 343 non-merge commits, 284
carrying `[devspec:…]`, **59 without — and all 59 of them multi-line. Zero single-line
commits escaped.** The deny path had had no opportunity to fire at all. The hole was
documented as deliberate ("the analyzer reconciles it server-side"); what was not
anticipated is that it is the *common* path rather than the edge case.

`heredocGitCommit` adds the two multi-line forms whose message is a **single-quoted**
heredoc, where the shell expands nothing and the text is exactly the bytes between the
delimiter lines:

```
git commit -F - <<'MSG'        git commit -m "$(cat <<'MSG'
subject                        subject
                               MSG
body                           )"
MSG
```

Validation reuses `simpleGitCommit` on the equivalent normalised command rather than
reimplementing it, so every rule about prefixes, global options, refused flags and
duplicate messages applies here unchanged and cannot drift from it.

Still refused, and refusing still means allow: an **unquoted** delimiter (expansion
applies), `<<-`, a second heredoc, a substitution that is not exactly `cat` of one
heredoc, a backtick anywhere, unexpected trailing text, and a head containing an
expansion.

`-F <path>` stays refused deliberately. The only outcome available would be a denial —
a reference cannot be stamped into someone else's file by rewriting a command — and the
file may be written by the very compound command being inspected, so reading it at
PreToolUse time can be wrong in a way the inline forms never are.

**Stamping targets the subject line, inside the heredoc.** Not after the delimiter,
which is outside the message; and not the last body line, which is routinely a
`Co-Authored-By:` trailer. The rewritten command is round-tripped through a real
`git commit` in the suite rather than trusted from offset arithmetic.

### The reminder went to the terminal, where nobody driving from a phone can see it

`maybeNudge` emitted `systemMessage` only — the human's channel, and on this project a
great deal of work is driven from a phone where no terminal is ever rendered. The party
that can act on the reminder is the agent, which reads `additionalContext`. It now
emits both.

Its wording changed too, and for a sharper reason. It used to promise that a commit
"will be refused unless its message carries `[devspec:<full-uuid>]`" — true only of the
shapes this can read, so untrue of most commits — and it named the reconciliation that
happens afterwards. Both together read as a safety net, and an agent that believes
something will tidy up behind it has less reason to do the cheap correct thing now. It
now asks for a claim or a thin last-mile item directly, and mentions no backstop.

## 0.17.0 - 2026-08-19

### A reference is now confirmed to exist, not just to look right

`[devspec:<uuid>]` was checked for shape only. Shape is not existence: a correct short
code with a wrong uuid tail is well formed, reads as linked to every human who sees it,
and links to nothing. That is not a hypothetical — it reached shared `staging` during
this programme and was recovered only by the authoritative link `record_implementation`
wrote afterwards.

0.16.x declined to check online because no purpose-built endpoint existed and the
alternative was an auth-bearing round trip in front of every commit. `validate_commit_reference`
now exists, so a present reference is confirmed against the project this folder belongs
to, using the jurisdiction the folder already carries — a `.devspec/project.json` pin and
`git remote get-url origin`.

**Only a definitive `not_found` denies**, and the message names the cause rather than the
rule: a wrong uuid tail, or an item belonging to another project. It is recoverable in
place like the other two denials.

### The network dependency cannot stop you working

- A commit with **no** reference makes no network call at all. The nudge, the stamp and
  both local denials still work with the machine unplugged.
- The one call is bounded at **2.5s** — a fifth of the hook's own 10s budget. No answer
  is not an answer.
- Timeout, refused connection, DNS or TLS failure, HTTP error, MCP error, an unresolvable
  project, an unparseable body and absent credentials all resolve to "no answer", which
  allows. The contract's four outcomes are honoured exactly: `unavailable` and
  `indeterminate` are never collapsed into `not_found`.

The tests drive a real HTTP server and a real closed port rather than a stubbed caller,
because every outcome that must allow is a transport failure — including one that spawns
the installed manifest command against a server answering `not_found` and asserts the
denial arrives through the real hook.

### Credentials are found from the main worktree, like jurisdiction already was

Driving the finished change at the real server immediately exposed a second instance of
the bug 0.16.0 had: `.mcp.json` is normally untracked, so a linked worktree carries no
credentials, and the contract *requires* work to happen in one. Resolving only from the
cwd left the new check silently inert for the only workflow it protects — allowing every
commit and looking, from the outside, exactly like a server that always says yes.

Credentials are now resolved from the cwd chain and then from the repository's main
working tree, which is what `devspecFolderMarker` has always done for jurisdiction.

`resolveDevspecMcpAuth` also takes an optional `env`, so the hook resolves credentials
from the environment it was handed rather than the ambient process. Existing callers are
unchanged.

## 0.17.1 - 2026-08-19

### The pin is found from a worktree too

`findProjectPin` — the connect-time lookup that tells DevSpec which project this folder
belongs to — walked only the cwd chain. The pin is normally untracked, so a linked
worktree carries none, and the implementation contract *requires* work to happen in one:
every isolated session was therefore unable to name its own project, and connect simply
omitted `pinned_project_id`.

It now consults the repository's main working tree as well, which is what
`devspecFolderMarker` has always done for jurisdiction and what 0.17.0 taught the
credential lookup. Same rule, third and last place in this plugin that needed it.

The rule itself is no longer local knowledge: contract **4.1.0** states it in
`commit_provenance_contract.project_association` — *jurisdiction is a property of the
repository, not of the working directory; a linked worktree inherits it* — so a host
that has never read this changelog can still get it right.

## 0.16.1 - 2026-08-19

### The commit check can now read the commits real work actually makes

0.16.0 could only read a bare `git commit -m "…"` run in the session's own working
directory. That sounded reasonable and was nearly useless, for a reason that only shows
up in practice: Claude Code resets the shell cwd on every Bash call, and the
implementation contract requires work to happen in an isolated worktree. So a real
commit is always one of

```
cd <worktree> && git commit -m "…"
git -C <worktree> commit -m "…"
```

and 0.16.0 refused both — compound command, and a global option before the verb. Since
refusing means allowing, the check simply never fired for isolated work. Teeth that look
mechanical and never bite are worse than none, because the capability table claims them.

Both forms are now read, and reading past them is honest for one reason: neither can
author a commit or change which verb runs. `cd` only moves; `-C` only names a directory
and takes exactly one value, so the verb's position stays known. `--no-pager` and
`--no-optional-locks` are accepted on the same grounds.

Still refused, and therefore still allowed: a second separator (`cd a && cd b && …`), a
prefix that is not exactly `cd <one-path>` (`npm test && git commit …`,
`git add -A && git commit …`), `cd` with an option or without a path, any other global
option, `;` as a separator, and everything 0.16.0 already declined — aliases,
path-qualified git, `--amend`, `-F`, expansions, `-m` twice.

### Upgrade note for anyone coming from 0.15.x

If a Claude session is **already running** when you upgrade, run `/reload-plugins`
before doing anything else. The 0.15.x hook manifest pointed at `claim-guard.mjs` and
was written to *deny when the hook fails*; 0.16.0 deletes that script, so a session
still holding the old manifest refuses every `Bash`, `Write` and `Edit` with "DevSpec
denied mutation because the claim guard failed" until it reloads. New and reloaded
sessions are unaffected, and the 0.16.x manifest cannot do this — its failure path
allows. This was observed for real during the 0.16.0 rollout, not theorised.

## 0.16.0 - 2026-08-19

### Editing and running code are never blocked again; commits carry the provenance

The plugin no longer tries to work out whether a command is a "mutation". It could not
do that reliably, and the attempt is what produced every frustration you hit: blocked
reads, blocked tests and typechecks, blocked `git fetch`, blocked worktrees, blocked
cross-repository work, blocked post-implementation verification, and a redirect or a
`$VAR` turning an ordinary command into a refusal. Denying on *uncertainty* was the
defect, not the missing allowlist entry.

`claim-guard.mjs` is **deleted**, not disabled. With it go the shell tokenizer, the
read-only command allowlist, redirect classification, the `$`-expansion rule, the
scratch/memory write exceptions, the allowance the plugin needed for its own commands,
and the claim-scoped repository permission model. Nothing needs allowing when nothing
is denied.

What replaces it acts on the one thing that is actually decidable — a commit message
either carries a `[devspec:<uuid>]` reference or it does not:

- **Edits and execution are never denied.** No claim, no marker, unattended, delegated,
  mid-worktree, offline — irrelevant. Nothing is blocked.
- **One reminder, once.** The first unclaimed edit in a repository prints a single
  note that a commit will need a reference. It never repeats and never blocks.
- **Commits are read only where the shape is unambiguous** — a plain
  `git commit … -m "message"`. Aliases, compound shell, `--amend`, `-F`, expansions,
  `git -C`, merge/rebase/cherry-pick and GUI commits are allowed untouched and
  reconciled server-side by the unlinked-commit analyzer instead.
- **A reference is a link; a live claim is not required.** This is the fix for the
  worst of the old behaviour: a valid reference now passes after
  `record_implementation` has released the claim, on follow-up work, and across
  repositories.
- **DevSpec appends the reference for you.** When exactly one claim is active, the
  reference is added inside your commit message and reported. Two active claims are
  never guessed between.
- **Only two things are ever refused:** a readable commit with no reference and no
  single claim to stamp from, and the ambiguous two-claim case. Both come with the
  complete recovery — reuse or create the smallest item, add the reference, retry —
  and neither ends the turn. A thin last-mile item is a perfectly good answer.

Everything uncertain allows: unreadable state, malformed hook input, a crashed hook,
a missing Node runtime, uncertain project jurisdiction. The hook makes **no network
call**, so offline work is unaffected.

`git push` is recognised but never blocked. Blocking it would need a safe,
non-destructive way to link commits that already exist, and until that exists the ADR
forbids the block.

Project jurisdiction is unchanged from 0.15.4 and still required for any of this: the
folder needs a `.devspec/project.json` pin or a project-scoped config registering
DevSpec, found in the folder chain or the repository's main checkout. The pin governs
only local behaviour — DevSpec's own commit ingestion and audit trail never depend on
it.

**One deliberate limitation, stated plainly:** a reference is checked for *shape*, not
verified to exist. A correct short code with a wrong uuid suffix will pass this hook.
Catching it would mean a network call and an auth dependency in front of every commit,
for a case the server already resolves.

## 0.15.4 - 2026-08-19

### The guard only applies in DevSpec project folders

The PreToolUse hook fires on every `Write`, `Edit` and `Bash`. The plugin is
normally installed at *user* scope, so that means every folder on the machine —
and each one was gated on a DevSpec claim. In a folder that has nothing to do with
DevSpec no such claim can ever arrive, so ordinary work in unrelated projects was
simply blocked.

Jurisdiction is now positive and local: the folder must carry a DevSpec marker,
either a `.devspec/project.json` pin or a project-scoped config that registers
DevSpec (`.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`,
`.claude/mcp.json` — an `mcpServers` entry, an `enabledMcpjsonServers` entry, or
an `enabledPlugins` entry). No marker means "not ours", not "unknown, so deny".
The search runs from the working directory up to the repository root — never at or
above your home directory, where a stray marker would otherwise claim everything
you own — **and** at the repository's main working tree, because worktrees are
routinely created outside the repository root and these config files are usually
untracked, so a linked worktree's own checkout has no marker even though its
repository plainly is a DevSpec project.

**Check your setup if you relied on the guard.** If a DevSpec project folder has
no marker at all — the DevSpec MCP server registered only at user scope, no pin —
the guard now stands down there. Add a `.devspec/project.json` pin, or register
DevSpec in the project's `.mcp.json`, to keep it.

Two things deliberately do not change. A held claim keeps the guard fully active
regardless of markers, so a session that is already tracking work still owes the
commit gate its claim tag. And jurisdiction follows the *session's* folder, so
from a non-DevSpec folder the guard no longer gates an absolute-path write into a
DevSpec repository — which is this guard's long-standing stance rather than a new
one: a claim is provenance authority, not filesystem permission, and
cross-repository file work has always passed through Claude's own permissions.

### A shell redirection no longer denies the command carrying it

The tokenizer returned "unparseable" for any unquoted `<` or `>`, and every gate
fails closed on unparseable. So a redirect — the most ordinary thing in a shell
command — denied the whole command:

    node …/devspec-remote-connect.mjs --owner-pid "$PPID" 2>&1   -> DENIED
    node …/devspec-remote-connect.mjs --owner-pid "$PPID"        -> allowed

That first line is what `/devspec.remote` prints. It is the one command that must
work *before* a claim can exist, because remote control is how an agent becomes
reachable for work at all — the same dead end 0.15.1 was released to fix, reached
by a different route. The read-only investigation the deny message explicitly
promises was broken the same way: `grep x y 2>/dev/null` was refused as though it
were a mutation.

Redirections are now parsed rather than refused, and kept out of the command words
(a redirect is not an argument). Each one is then judged on what it can actually
do. A file-descriptor duplication (`2>&1`), a read (`< file`) and a write to
`/dev/null` are inert. Anything that can create, truncate or append to a real path
is a write and still needs a claim, so `echo x > src/thing.ts` stays denied — as
does `node …/devspec-remote-connect.mjs > some/file`, which would otherwise be an
arbitrary write wearing an allow-listed script's name.

Two details worth naming. `>&word` duplicates a descriptor only when `word` is a
descriptor number; with any other word bash sends *both* streams to that file, so
`>&out.txt` is correctly treated as a write. And heredocs and herestrings (`<<`,
`<<<`) are still refused outright: their bodies are not modelled, so they keep
failing closed rather than being half-understood.

For a session that already holds a claim, the commit gate now ignores redirections
entirely, since a redirect cannot author a commit: `git log > out.txt` is no longer
refused as unverifiable, while `git commit -m "…" > out.txt` still needs its claim
tag.

## 0.15.3 - 2026-08-18

### A claim covers the repository, so a worktree keeps it

Claim evidence was keyed on `git rev-parse --show-toplevel`, and a linked
worktree answers that with *itself*. So the claim vanished the moment the session
moved into one — which is precisely what the implementation contract asks agents
to do, and what `Agent(isolation: "worktree")` does to a delegated subagent.

Observed, with a claim held by the parent:

    ordinary subagent    -> ALLOWED
    worktree-isolated    -> DENIED (cwd .claude/worktrees/agent-<id>)

The isolated subagent could not write, and could not rescue itself either: the
item was already claimed by its parent, so its own `claim_work_item` would have
needed `force`. Delegating implementation to a subagent is a normal way to work,
and it silently lost the claim.

Evidence is now keyed on `git rev-parse --path-format=absolute --git-common-dir`,
which is the same path from the main checkout and from every linked worktree. One
repository, one identity. `EnterWorktree` mid-task keeps working for the same
reason. Session scoping is untouched — another session still cannot see your
claim — and a directory that is not a repository still falls back to itself.

**One-time effect when you upgrade:** the evidence key changes, so a claim you
are holding right now stops being recognised and needs claiming once more. There
is no dual-key compatibility path, deliberately.

Ordinary subagents were already fine and stay fine: the hook payload carries the
parent's `session_id`, not an agent-scoped one, so a delegated agent inherits the
claim it is working under. That is now covered by a test rather than assumed.

## 0.15.2 - 2026-08-18

### The guard works on Windows, and stops gating writes it has no interest in

**Windows was blocked outright.** `readEvidence` required `(mode & 0o077) === 0`
on both the state directory and the evidence file. Node synthesises permission
bits on Windows — directories report `0o777`, and `chmod` only toggles the
read-only attribute — so those checks were permanently true there and no claim
was ever readable: every mutation denied, for ever, exactly like 0.15.0 but
scoped to one platform. Restrictive modes are still set everywhere as a best
effort; they are only *asserted* where the platform can express them.

**Windows paths survive tokenisation.** Inside double quotes a backslash escaped
every character, so `"C:\Users\x\hooks\scripts\devspec-remote-connect.mjs"`
became `C:Usersxhooksscriptsdevspec-remote-connect.mjs` and resolved to nothing.
POSIX escapes only `$`, a backtick, `"`, `\` and a newline inside double quotes,
which is now what happens — a tokenizer that disagrees with the shell about a
word is the bug, not the safeguard. `\` + CRLF is a line continuation like `\` +
LF, so the documented multi-line connect invocation survives Windows line
endings, and `node.exe` is accepted alongside `node`.

**Your agent memory and scratchpad are no longer gated.** With no claim the guard
denied every write regardless of target, so an agent could not keep a note or
write its own memory — and the timing was the sharp end: the moment a lesson is
worth writing down is right after `record_implementation`, which is precisely
what clears the claim evidence. Writes inside `~/.claude/projects/*/memory/` and
a session scratchpad are now outside the gate, because nothing written there can
reach a commit.

That allowance is deliberately narrow. `~/.claude` is **not** permitted broadly —
`settings.json`, `CLAUDE.md` and `plugins/` live there and a write to any of them
could remove this hook. The temp directory is **not** permitted broadly — the
claim evidence lives under it, and an agent able to write there could mint its
own claim. Both exclusions are tests. Targets are canonicalised before the
comparison, so a symlink out of the memory directory into a repository resolves
and is denied, and containment holds on case-insensitive filesystems.

Real Windows and macOS execution was not performed for this release: platform
behaviour is injected and covered by simulation, and the path rules use `path`
APIs throughout rather than hand-rolled separators.

## 0.15.1 - 2026-08-18

### The claim guard could never unlock, and blocked the plugin's own commands

0.15.0 shipped a gate that no claim could open. Four fixes, all in
`hooks/scripts/claim-guard.mjs`:

- **A real claim is now observed.** `claim_work_item` answers with the claimed
  row spread beside the server's own flag — `{ ...claimed, claim_success: true,
  work_claim_ref }` — so the item is named by `id`. The guard demanded exactly one
  uuid in the whole payload and an `action_item_id` key, and a real response
  carries neither: it also contains `project_id`, `parent_action_item_id` and an
  id per acceptance criterion. No claim was ever recorded, so every `Write`,
  `Edit`, `NotebookEdit` and non-allowlisted `Bash` call was denied permanently,
  in every session. The suite passed because its fixtures were hand-written to a
  shape no server sends; they are now captured from real responses.
- **Evidence clears again.** Only `release_work_item` returns `success: true`.
  `record_implementation` and `fail_work_item` return the updated row, so
  requiring a success flag left a finished claim authorising mutation until it
  aged out.
- **`/devspec.remote` and `/devspec.remote-stop` work without a claim.** Both are
  `node "${CLAUDE_PLUGIN_ROOT}/hooks/scripts/…"` invocations, and `node` is not a
  read-only program, so both were denied — a deadlock, because remote control is
  how an agent becomes reachable for work in the first place. The allowance is
  keyed on script identity (resolved into this guard's own directory, one of five
  named control-plane scripts), never on the `node` program: `node -e`, `-p`,
  `--require`, `--input-type`, a same-named script elsewhere and backtick or
  `$(…)` arguments are all still denied.
- **Quoting is understood.** One tokenizer now parses the command, so a path
  containing a space survives: `git -C "/DevSpec Autopilot Plugin/repo" log`
  previously arrived as the verb `b/c`-style fragment and was denied, which is
  every plugin checkout on a normal machine. `<`, `>` and backticks inside quotes
  are literal text rather than a whole-command veto, and each segment of a
  compound is judged on its own — so `git add … && git commit -m "… [devspec:id]"`
  is possible again instead of being refused as "chained".

Unquoted redirection, subshells, command substitution, pipes into writers,
env-prefix attacks, `find -delete`, `git branch -D` and untagged commit
production are all still denied, with regressions for each.

## 0.15.0 - 2026-08-18

### A successful claim is required before mutation

- Session start points Claude Code to the canonical implementation contract at
  `devspec://product/implementation-contract` rather than embedding a lifecycle
  copy in the plugin.
- `Write`, `Edit`, `NotebookEdit`, and mutating `Bash` calls are denied until
  this session has observed the server's successful `claim_work_item` result.
  Conservative read-only shell compounds remain available before claim, and a
  project-level claim may cover file targets in several repositories. Successful
  matching record, fail, or release results clear the evidence.
- Direct commit-producing git commands are gated mechanically. Passing the guard
  never auto-approves a tool: Claude's ordinary permissions still apply.
  Arbitrary claimed Bash remains possible, so opaque scripts and configured git
  aliases are outside the command-text gate and remain an explicit residual.

## 0.14.0 - 2026-08-17

### Nine commands removed — two remain

`/devspec.work`, `.create`, `.commit`, `.link`, `.help`, `.done`, `.brainstorm`,
`.session-brainstorm` and `.verify-connection` are deleted. `/devspec.remote` and
`/devspec.remote-stop` stay.

**Why these two survive and the others do not.** Connecting runs a deterministic
script — resolve the project, pin the folder, register the connection, arm the
poller, write state — that a model improvises badly and that can be tested. That
is what earns a command. The other nine were a page of prose each, telling a
model to call one MCP tool it could already see.

**Nothing was lost.** What those commands actually taught now lives in the tool
schemas themselves, server-side, where it is written once and reaches every host
the moment it changes — instead of being copied into six repositories with no
way to notice when one drifts. `create_action_item` already coached intent and
acceptance criteria; `record_completed_work` already covered imperative titles
and who testing notes are written for.

**What you do instead:** say it.

    Work on DevSpec action item 4f2a
    Work these in order: 4f2a, 9c1b, 2e7d
    Log a DevSpec item for the login bug
    Write the commit message for 4f2a

DevSpec's web app copy buttons emit exactly these lines, so "copy" and "type it
yourself" produce the same thing. A sentence also works in a host with no plugin
at all, which a slash command never could.

**`--plan` note for Cursor users:** `devspec.brainstorm` was the only route to
Cursor's plan mode from DevSpec, so that goes with it. If you want plan mode it
should come back as a deliberate feature, not as a leftover.

**The README's "Stage for Autopilot" section is also gone.** It described work
being handed to an idle session — a dispatch model deleted some time ago. Nothing is ever sent work now: an agent reserves what it was asked
to do.

## 0.13.0 - 2026-08-17

### An agent reserves its work — nothing is dispatched to it any more

`get_assignment`, `acknowledge_assignment` and `resolve_assignment` are gone from the server, along with `get_next_work_item`. There was nothing left for them to do: the dispatch model that sent work to an agent was deleted, so there is no batch to receive, no receipt to give, and nothing to close.

What replaces them is one verb. **`reserve_work_items({ action_item_ids, connection_id })`** — the ordered set you are about to work, held so no other agent takes it mid-run — then `claim_work_item` per item as you reach it. The batch closes itself when its last member is recorded, failed or released.

**`/devspec.work id1,id2,id3` now reserves the set up front.** The app has emitted one command carrying several ids since 0.12; until now the agent claimed them one at a time with nothing holding the rest, so a second agent could take id3 while the first was still on id1.

**Read `skipped`.** An item another agent already holds comes back with a reason naming the holder rather than failing the call — and reporting the batch as yours anyway is how an owner ends up believing work is in progress that nobody has.

### Only the agent holding an item can release or fail it

`release_work_item` and `fail_work_item` had no ownership check at all, and `claim_work_item`'s compared USERS — which cannot tell two of your own agents apart, because a DevSpec token is account-wide. On 2026-08-16 a sibling connection released work another agent was actively on, leaving the item unclaimed while the reservation still said claimed.

All three now check the reservation against the `connection_id` you pass, server-side. Pass it. A stale hold — an agent that died mid-run — is still always releasable with `force` and a reason, and is recorded as a takeover naming who did it, rather than reading like the holder handing work back.

## 0.12.0 - 2026-08-17

### `--unattended` is gone, and nothing replaced it

The work command took a flag that installed a mode for the whole run: never ask, never wait, auto-pick when a name is ambiguous. It read like a safety feature and was really a licence to guess, and on this host it was not even true — a run marked unattended still narrates its whole result into the terminal, so the operator sits watching a live terminal anyway. The mode existed in the protocol and not in reality.

It is deleted: the flag, the `Mode:` line in the item header, the per-step "interactive asks / unattended does X" forks, and the two mode-specific contract resources (`devspec://product/implementation-contract/attended` and `…/unattended`) which are now one document at `devspec://product/implementation-contract`.

Nothing takes its place — no timeout, no patience window, no ask-policy setting. Two rules already cover it. **Ask only what is not yours to decide**, never a detail the recorded intent and acceptance criteria already settle. And **do not assume someone is waiting to answer**: before you have claimed anything, an unanswerable question means saying what you need and stopping; after you have claimed, it means failing the item with a precise reason. Neither depends on whether a human happens to be watching, which is the thing the mode was pretending to know.

The brainstorm phase no longer asks whether you want it — it runs when the invocation asked for it, and a plain work run skips it silently.

## 0.11.2 - 2026-08-16

### Connect reports the session you are actually on

Re-running connect on a conversation that was already attached printed `Session: none — available`. The connection was still in its room — the state file and the poller both had it — but the status block was reading the session *this invocation had attached*, and a bare re-run attaches nothing. So it reported a room-less connection that was in a room.

That is not a cosmetic difference. An agent that believes it is sessionless answers with `report_progress` instead of `post_session_message`, which means its reply goes somewhere the person driving it cannot see. The same bug also skipped the orientation seed, so a re-connecting agent got no room context at all.

Connect now reports what was persisted rather than what this run happened to do.

## 0.11.1 - 2026-08-16

### Reconnecting no longer throws away the mail that arrived while you were gone

0.11.0's connect printed its wake-stream command with `--from-end` every time. That flag does not merely start reading at the end of the inbox — the wait script *writes* the new offset — so an agent that reconnected and ran the printed command exactly as given permanently discarded any owner message the poller had already written while it was disconnected. The command file said to use `--pending` when arming an existing connection; the script it told you to run contradicted it.

Connect now prints `--from-end` only for a connection created moments earlier, which cannot have an inbox yet, and `--pending` for everything else — a soft reconnect, an already-live conversation re-running connect, or a connection being attached to a session. When it prints `--pending` it says why, so the difference is visible rather than mysterious.

Found by using it: the first reconnect through the new path printed the wrong flag.

## 0.11.0 - 2026-08-16

### Connecting stopped being a ceremony

Connecting used to be something the model *performed*: check node, read the git remote, resolve the conversation id, look up the bond, list the projects, register, attach, write state, start the poller. Nine steps, each a tool call with a result and a line of narration — and not one of them needed judgement. Measured on a cold session, that ritual and the command file describing it accounted for **34.5k tokens** of an 87.7k connect footprint.

- **One command now does all of it.** `hooks/scripts/devspec-remote-connect.mjs` resolves the facts, registers, attaches if you asked for a session, writes state, starts the poller, seeds the room, and prints both the status block and the exact wake-stream command to run next. `/devspec.remote` went from 39,061 to 14,889 bytes; `/devspec.work` from 45,643 to 24,278.
- **It decides nothing.** It sends the git remote and the folder pin up as facts and lets the server arbitrate scope — which is what lets a stale pin copied in with a template correct itself instead of hijacking a folder. The `list_projects` round-trip is gone entirely: the server resolves the project from the remote.
- **Reconnecting no longer re-reads what you already know.** The connection state now retains the instruction-tier fingerprint, so a reconnecting conversation is told the tiers are unchanged instead of being handed all four again. Orientation reads are bounded and echo that fingerprint, so the same texts are never sent twice inside one connect — and the seed always reports how much of the room it saw, so a bound is never a silent truncation.
- **`/devspec.work` points at the product contract** (`devspec://product/implementation-contract/{attended,unattended}`) instead of restating its rules. DevSpec owns what an implementation must do; the command file owns only the Claude Code mechanics for doing it here.

Nothing about the pump changed: `devspec-remote-poll.mjs` and `devspec-remote-wait.mjs` are untouched.

## 0.10.0 - 2026-08-14

### A session an agent opened is just a session

- **`--new` no longer creates a private session.** It creates an ordinary shared one, visible to the project like any other. Privacy was never asked for — it was inherited from the entry point, so opening a channel from a terminal quietly produced a room your team could not see, and it stayed that way until somebody noticed.
- **`--private` is the new opt-in.** `/devspec:devspec.remote --new --private` creates the session private, for the times you actually want that. On its own or with `--session` it does nothing, and the command says so rather than ignoring it silently. Access is still one dial away in the session's People panel afterwards, as it always was.
- **The "Remote" badge is gone from the sessions list** (server side). How a session was opened is not a property worth labelling on every row; who is attached is already shown by the connection strip and the Agents page. The "Remote control" type filter still exists for anyone who wants to narrow to them.
- **The "Private" badge now means what it says.** It was only ever drawn on remote-control rows, so a private ordinary session looked identical to a shared one. It now shows for any private session, whatever its type.

Nothing about private sessions is removed — only the assumption that an agent wanted one.

## 0.9.0 - 2026-08-14

### A folder with no repo can say which project it belongs to

- **Reads `.devspec/project.json`.** A folder with no git remote — a project you started in DevSpec before the code existed — can now name its project with a one-line pin file: `{ "project_id": "<uuid>" }`. Every command that resolves a project reads it: `/devspec.work`, `/devspec.create`, `/devspec.done`, `/devspec.brainstorm`, `/devspec.remote`, `/devspec.verify-connection`.
- **"No DevSpec project tracks this repo" is no longer a dead end.** That hard stop now fires only when there is neither a pin nor a matching remote. Before this, planning a project in DevSpec and having an agent write the code was impossible for anyone with more than one project: every call failed at resolution.
- **The pin is passed as `pinned_project_id`, never as `project_id`.** They are not interchangeable. `project_id` is an explicit override that outranks a verified git remote; the pin is only a local assertion, and the server deliberately ranks it BELOW a remote it can verify. Commands send whichever signals they have and let the server arbitrate — precedence is never decided locally.
- **A real remote always wins.** So a pin that arrives by copying a template or forking quietly stops mattering the moment the folder has its own repo, instead of hijacking it. And because the pin holds no file paths, moving or renaming the folder never breaks it.

## 0.8.1 - 2026-08-14

### A quiet connection stays up while the host process is alive

- **Removed the 72h idle-disconnect.** The poller no longer stamps `idle_timeout` and exits after three quiet days. A connection lives as long as its Claude Code process, unless you End it or run `/devspec:devspec.remote-stop`.

## 0.8.0 - 2026-08-11

> **Superseded — non-normative history:** This release documented the retired assignment-delivery model. Do not follow its migration, routing, unattended-mode or idle-connection directions. Since 0.13.0, nothing sends action-item work: a conversation must ask for named items, then the agent reserves them and claims them in order. Explicit owner-scoped automation runs use their separate typed path.

### The `/autopilot.*` commands are gone — staged work now arrives at any idle connection

**Migration:** if you used `/devspec:autopilot.start` (or `--drain` / `--all` / `--items` / the other queue flags), there is nothing to relearn and nothing to install: stage the items in DevSpec (**Stage for Autopilot** / approve a plan) and keep an ordinary `/devspec:devspec.remote` session idle. DevSpec hands the batch to it. `/devspec:autopilot.status` / `.stop` / `.history` have no local loop left to report on — the Agents page is the status, `/devspec:devspec.remote-stop` is the stop, and run history is the assignment and item record.

- **The plugin no longer chooses its own work.** The old loop pulled a global queue with `get_next_work_item` and decided locally what to take; the server now routes a staged batch to a connection and the plugin only ever works what it was handed. The filter flags existed only to steer that self-selection, so they die with it rather than being silently reinterpreted.
- **Unattended is a mode, not a command.** The only real difference between an interactive agent and an unattended one was ever the instruction set — "read the room" versus "work the batch, fail loudly, don't chat". That second set is exactly what a dispatched assignment needs, so it now lives in one place: the dispatch-protocol section of `/devspec:devspec.remote` (step 8a), which states explicitly that batch rules override conversational rules for the duration of the batch. No replacement command, skill or `--unattended`-on-remote flag is created.
- **`fail_work_item` joins the remote allow-list** so a batch member that can't be done safely fails loudly and the batch continues, instead of stalling on a question nobody is there to answer.
- The same deletion lands across the Cursor, OpenCode, Grok, Antigravity and Codex plugins under the same item, so the concept doesn't survive in one tool after leaving another.

## 0.7.4 - 2026-08-07

### A screenshot can no longer go missing between the inbox and the agent

- **The 0.6.2 fix only covered half the path, and the other half lost a screenshot six days later.** Attachments were decoded to disk when the wait script *printed a stream event*; the inbox line kept the raw payload, deliberately, as "the durable record". But a long owner command is **truncated** in the host's notification, so the only way to read the whole thing is to open `inbox.jsonl` — precisely the path the fix did not cover. The obvious reader there is `console.log(m.content)`, and the attachment vanishes with nothing said to anybody. That is what happened on 2 Aug, on a build that already had the fix.
- **Decoding now happens when the inbox is WRITTEN, not when it is read.** The record is self-describing: every attachment in it is a descriptor naming a real file on disk. A reader that prints only `content` can no longer silently lose one, because there is no longer a payload hiding behind it. This also keeps the poller's own `.poll.log` free of base64 — 1.37MB per command for a 500KB screenshot.
- **The advisory tiers get the same treatment.** `owner_ambient` and `room_context` are room messages like any other and can carry a teammate's screenshot. They are still never acted on, but an agent reading the room can now open what the room was looking at.
- **Materialisation is idempotent, which is load-bearing rather than tidy.** The wait script still runs it over everything it reads. Without a pass-through for its own descriptors it would look for a payload, find none, and drop the attachment — a worse bug than the one being fixed. It is asserted directly in the tests, and it is also what keeps inbox lines written by an **older** poller working, since a running poller keeps the code it started with until the agent is relaunched.
- **The command doc now says attachments exist at all.** It never did — so the only record of the trap was one agent's private memory on one machine. It now states that a `delivery: "file"` path is part of the instruction, and that an ad-hoc inbox reader must print `attachments` alongside `content`.

## 0.7.3 - 2026-08-04

### Memory search returns a card now, so the plugin has to be able to read the body

DevSpec's `search_memories` (and `get_decisions` / `get_conventions`) changed today: they return a **card** — title, one-line summary, id, state — instead of full memory bodies, because a 15-result search was returning over 600,000 characters. The full text now comes from a new `get_memory` tool.

- **Five commands could have found a memory and never read it.** `devspec.brainstorm`, `devspec.remote`, `devspec.session-brainstorm`, `devspec.work` and the `autopilot` skill all allow-list `search_memories`, and an `allowed-tools:` list is a hard gate — a tool absent from it cannot be called. `get_memory` did not exist when those lists were written, so without this release those commands get cards and have no way to reach the body. Nothing errors; the agent just quietly has less to reason with.
- **The instruction it broke was the safety-relevant one.** Four of those commands say "`search_memories` FIRST and `supersede_memory` the stale match instead of duplicating". Yesterday that judgement was made against full bodies. On cards alone, an agent would overwrite an entry in the team's shared decision record having read only its one-line summary. Each of those now says to `get_memory` the match and read it in full first — a card is enough to choose WHICH memory you mean, not enough to justify replacing it.
- **The autopilot loop needed more than a tool name.** Its memory step is marked *MANDATORY — never skip* and tells the agent to treat what comes back as **hard constraints**. A constraint is exactly the thing you cannot safely obey from a summary: the summary states the decision, the body carries the qualifications and exceptions. That step now says to `get_memory` any card that looks like it binds the work — an unattended loop obeying a constraint without its exceptions is how it confidently does the wrong thing.

Nothing else needs reinstalling for the DevSpec-side change: MCP tool definitions come from the server, so a reconnect picks up the renamed `body` parameter and the now-required `title` on `record_memory`. **This release is required only because `allowed-tools:` lists ship inside the plugin.**

## 0.7.2 - 2026-08-02

### A connected agent no longer wakes itself up once a day for nothing

- **Measured, not theorised.** The 24h cap fired on schedule two days running against a healthy owner-anchored stream. Each firing spent a model turn on a wake that carried no owner mail and a re-arm that changed nothing — and the host reported the non-zero exit as a failure on top of that. *"in a metered product that is real money spent on zero work."*
- **The cap was buying nothing there.** A deadline is a zombie backstop, not a policy. An owner-anchored arm already exits the moment the owning agent process goes, which is exactly the contract the poller has always run on with **no** time cap — it was at 2d+ uptime while this was written. So an anchored `--stream` arm now has no deadline at all.
- **An arm that cannot anchor still keeps the cap**, because for that one the clock is the only remaining guarantee that it cannot outlive its owner. That is the case `remote-control-state.mjs` already refuses to start a *poller* in, and it must not be given up here either.
- **The one-shot fallback keeps its cap unconditionally.** That asymmetry is deliberate: a one-shot arm is expected to be short-lived, so its 24h rollover is a rare edge case rather than a daily event, and exit-3-at-24h is an intentional contract.

## 0.7.1 - 2026-08-01

### A 24-hour rollover no longer looks like a crash

- **Observed in real use, one day after 0.7.0 shipped.** The wake stream hit its 24h cap exactly as designed, emitted its `listener_rollover` notice and exited 3 (non-terminal, "re-arm me"). The host then reported that as **"script failed (exit 3)"** — so a routine rollover reads, at a glance, like something broke. This is a non-terminal rollover that looked like an error: a non-terminal end that looks like an ending, which historically provokes the harmful reflex of re-registering a perfectly live connection.
- **The rollover notice now says so explicitly** — that the host may label the exit a failure, that it is not one, and that nothing is lost because re-arming resumes from the same cursor. The exit table says the same, and to trust the event over the host's summary label. The truth goes where the agent actually reads it, rather than relying on it to interpret an exit code correctly.
- No behaviour change: the cap, the exit code and the cursor are all unchanged.

Also confirms 0.7.0 in the field: that stream ran a **full 24 hours** as a persistent monitor before its own cap ended it, across an entirely idle period, and the re-arm drained a cursor exactly level with the inbox — nothing skipped, nothing replayed.

## 0.7.0 - 2026-07-31

### The wake channel is armed once per session, not once per turn

- **The failure this fixes.** 0.6.5's Stop hook correctly refuses to let an agent end a turn with nothing listening. But the listener it asked for was a *background task*, and Claude Code reaps background tasks at turn end. So: the agent armed correctly, the Stop hook saw a live listener and passed, the host then reaped it, the reap started a new turn with nothing armed, the Stop hook blocked, the agent re-armed — round and round, **one model turn per lap, with no way out**. Reproduced five times consecutively. No amount of agent diligence touched it, because the agent was already doing everything right; the failure was in *who owned the process*.
- **The wake no longer depends on something dying.** The listener used to wake the model by *exiting*, which is exactly what tied its lifetime to the turn. It can now run in `--stream` mode: it prints one line per owner command and keeps watching. Armed once with a persistent monitor, it lasts the whole session, so there is no re-arm to lose to a reaper — and nothing to forget.
- **The Stop hook was not weakened to achieve this.** It still blocks a turn ending with no listener, on exactly the same condition as before. A session-long listener simply satisfies it on every turn from a single arm. What changed is the way *out* of the block, which used to name the reapable arm.
- **"Live" and "will actually wake up" stop being different promises** on this host: the listener's lifetime is now the session's lifetime. 0.6.6's honest **Not reading** signal stays exactly as it is, for any host that cannot hold a stream.
- **No command is lost in the switch.** The inbox cursor is unchanged, and now advances only *after* a command has been handed over — so an interrupted delivery repeats rather than vanishes.
- The one-shot behaviour remains available for hosts with no persistent monitor; drop `--stream` and it exits on the first command as before.

### Maintainers: plugin families are independent implementations now

- **We no longer treat this plugin as canonical and port its scripts outward.** That practice produced a repeating cycle — fix one host, port the fix, break a second host, port *that* fix, introduce a third bug. What is shared is the DevSpec side: the MCP tool contract, the inbox format, the delivery contract, the skills, and the behaviour a connection must exhibit. **How** a host meets that contract is allowed to differ.
- **`devspec-remote-wait.mjs` is now `HOST_OWNED` and is never synced.** How you wake a model is the most host-specific thing in the plugin: Claude Code needs a session-scoped stream, Grok Build's monitor already turns every stdout line into an event, and Codex is a bridge with no local waker at all. This also retires the 0.6.5 maintainer warning below — the exit-3 change can no longer be carried into families whose exit tables would misread it.
- `sync-hooks.mjs` declares host-owned files on every run, so "owned by policy" can never again look identical to "somebody forgot to list it".
- Fixed: `marketplace.json` had drifted to 0.5.1 while `plugin.json` was 0.6.6, despite being documented as lockstep. Both are 0.7.0.

## 0.6.6 - 2026-07-30

### DevSpec can now tell you an agent has stopped listening

- **"Live" used to mean "the process is up", which is not the same as "work sent here will be read."** 0.6.5 stopped an agent going deaf in the first place; this reports the state honestly if it ever happens anyway. The poller now checks whether a wake listener actually holds the pidfile, counts any owner commands sitting unconsumed in the inbox, and sends both on the heartbeat it already makes. DevSpec shows such an agent as **Not reading** rather than Live, and stops offering it as available to dispatch to.
- **Armed is proved by a live pid, never by a leftover file** — a hard-killed listener leaves its pidfile behind, and trusting that would report exactly the lie this is meant to catch.
- **It will not cry wolf.** A missing pidfile only counts as evidence once this connection has armed a pidfile-writing wait at least once. Waits armed before that shipped never wrote one, so "no file" from them means "older build", not "deaf" — otherwise every healthy pre-upgrade agent would light up as Not reading at the very moment you were deciding whether to trust the new badge.

## 0.6.5 - 2026-07-30

### A remote agent can no longer go silently deaf while telling you it is fine

- **The failure this fixes.** You send your agent a command from your phone. Nothing comes back. The Agents page still says Live and available, so you reasonably conclude the connection dropped and reconnect. Nothing had dropped: the poller was healthy and had delivered every message correctly, but the one-shot listener that turns a delivered message into an actual agent wake-up had not been re-armed, so nobody read them. Delivery depended on the agent remembering a bookkeeping step at the end of every turn, and there was no backstop when it forgot.
- **Why it kept coming back.** The original design had one process that both heartbeated and woke the agent, so losing the waker also lost the heartbeat and the chip went Disconnected — loud and impossible to misread. Moving liveness onto a keeper-managed poller fixed "Live drops while the agent works" and left the wake channel with no keeper at all, so the thing still reporting Live was no longer the thing that wakes you.
- **Stop now refuses to end a turn deaf.** While armed, the wait owns a per-connection pidfile, so the Stop hook can prove whether anything is actually listening — and if a turn is about to end with no listener, or with commands sitting unread, it blocks and hands the agent the re-arm command. The guarantee moved from "the agent remembers" to "the hook enforces". Liveness is proved by a live pid, never by a leftover file, so a hard-killed listener cannot masquerade as a healthy one.
- **A blocked stop keeps you "working".** The turn genuinely has not ended, so the indicator stays on rather than reporting a finish that has not happened.
- **A reaped or aged-out listener no longer reads as a dead connection.** The wait used to exit 1 both for "a human ended this" and for "my arm aged out" — and the documented response to exit 1 is *stop*, so an agent following the instructions correctly tore down a perfectly live connection on a 24-hour rollover. Non-terminal cases now exit **3**, meaning "re-arm me, nothing is wrong", and exit 1 is strictly "a human or the server ended this".
- **The arming instructions now say not to pass a timeout**, since supplying a plausible-looking one was a way for an agent to manufacture this failure itself.

> Note for maintainers: `devspec-remote-wait.mjs` is in the sync's UNIVERSAL list, so the next `sync-hooks` run would carry exit 3 to the other plugin families — whose exit tables still document only 0/1/2 and would misread it. Propagate the docs with the code. The `mirror-turn.mjs` change relies on Claude Code's Stop-hook decision control and is not portable as-is.
>
> **Resolved in 0.7.0:** the wake channel is `HOST_OWNED` and no longer synced anywhere, so this hazard is gone rather than merely noted. This warning is the reason the tier was wrong — it describes a file that could not safely be shared, sitting in the list of files that are shared.

## 0.6.4 - 2026-07-27

### Every plugin's test suite now actually protects it

- **A shared file's tests travel with it.** The sync lists named implementations and their tests side by side, by hand, and the pairing had rotted: `resolve-mcp-auth.mjs` was synced while its test was not, so the Cursor plugin held an older test asserting an export the shared implementation no longer had — **its suite could not even load, on main**. `devspec-remote-poll.test.mjs` and `devspec-remote-wait.test.mjs` were absent from the lists too, so Antigravity had no copy of either. Tests are now derived from the implementation entry, so the pairing cannot rot again.
- **The failure used to be invisible.** A file in *neither* list counted as neither drift nor plugin-owned, so `--check` reported everything in sync while a downstream suite was red. It now reports a missing downstream test as drift, and warns about a canonical test that pairs with no synced implementation.
- **Owning an implementation now owns its test.** A plugin that keeps its own `resolve-mcp-auth.mjs` because its host stores the token elsewhere keeps the test that asserts that, rather than having the canonical one written over it.
- Result across the family: **Cursor red → 151 passing**, Antigravity 62 → 151, Grok Build 69 → 151 (its three owned tests untouched), Codex 38 → 68 (its own bridge poller test preserved).
- `scripts/sync-hooks.mjs` no longer runs a real sync when imported, and its pairing rules have their own tests.

## 0.6.3 - 2026-07-26

### Remote control — the "working" dots no longer die thirty seconds into a five-minute turn

- **Your agent stays "working" for the whole turn.** Arming the wait for the next command used to be treated as "the agent is idle", so it cleared the turn marker the poller had just written. Because agents are told to re-arm the *instant* they wake — precisely so owner mail arriving mid-turn is not dropped — an agent switched its own indicator off seconds into every turn and then worked on with the driver's UI showing nothing.
- **Worse than a cosmetic bug:** with the marker gone, the poller's next tick emitted `report_complete`, so the activity state machine recorded the turn as *finished* while it was still running.
- **Turn end is now owned by the Stop hook alone** (`mirror-turn.mjs stop`), which every plugin in this family registers. A *first* arm (`--from-end`) still clears the marker — that is the connect/reconnect case the original clear was written for, where a seed delivery can leave a turn nobody will ever wake for.
- Whether the dots appeared at all used to depend on *when* in its turn an agent happened to re-arm, which is why this read as intermittent rather than broken.

## 0.6.2 - 2026-07-26

### Remote control — screenshots you send from your phone now actually arrive

- **Attachments on an owner command are saved as real files and handed to the model as a path**, instead of being dumped into the turn as base64. Previously the wake payload carried the server's raw `content` *and* its `dataUrl` — the same bytes twice. A 500KB screenshot measured at **1.37MB of stdout, roughly 341,000 tokens** of base64 that the model still could not see as an image. It is now **589 bytes** and a path the host can open, with the decoded file written to `~/.devspec/remote-control/connections/<id>.attachments/`.
- **Small text attachments stay inline** (under 2KB) — a file path for a 30-byte note helps nobody.
- **Nothing is dropped silently.** If an attachment cannot be written to disk, the descriptor says so and points at `get_session_transcript`, rather than quietly omitting it.
- Filenames are sanitised, so an attachment called `../../etc/passwd` lands as `passwd` inside the attachment directory and nowhere else.

## 0.6.1 - 2026-07-26

### Remote control — a dropped agent now says *why* it dropped

- **`owner_gone` is no longer reported as `local_stop`.** When the poller detects that its host process has died it tears itself down — but it stamped that with the same `local_stop` value the server gets when you deliberately run `/devspec.remote-stop`. On staging that made 117 connection ends indistinguishable, so "why do agents disconnect mid-conversation?" could not be answered from the data at all. The two are now separate reasons, and the Agents page says "The agent process exited" rather than "Local agent disconnected".
- **A relaunch still resumes your agent.** `owner_gone` is a *recoverable* end, so re-running `/devspec.remote` after Claude Code exits reconnects the same connection instead of registering a fresh one with a new codename. (Had it been added as a new reason without this, every restart would have silently become a new agent.)
- **Requires DevSpec staging with `owner_gone` in the `heartbeat_connection` enum.** An end reason the server does not recognise is discarded rather than rejected, which would skip the sticky end and leave a zombie "Live" chip — so the server change ships first.

### Internal

- The seed/advisory split is now covered by tests rather than only by a comment: `splitRoomWindow` asserts that a cold launch filters the **command** half only and never the advisory half, which is the invariant that makes a reconnecting agent arrive oriented.

## 0.6.0 - 2026-07-25

### Remote control — long-poll transport, and the room arrives with the command

- **The polling interval is gone.** One held `poll_connection` call replaces the old three-call tick (`heartbeat_connection` + `get_connection_dispatch` + `get_session_transcript`). The server holds the request open (~25s) and answers the instant something lands: **~2 requests/min instead of 8, and ~0 delivery latency instead of up to 15s.** Fixed intervals survive only as error/empty-turn backoff.
- **Room context is now delivered WITH the command.** A wake payload begins with a labelled `room_context` event — `owner_ambient` (your owner talking in the room, but not to you) and `room_context` (teammates, Dev, other agents) — followed by the command last. Previously advisory was written to a side file and reading it was an instruction the model had to remember; an agent could hold "1", "2", "3" on disk and still fail to answer "what's the next number?". Because a long-poll returns the instant anything arrives, the poller carries advisory forward since the last command so it is genuinely there when the command lands.
- **Reconnect arrives oriented.** A cold launch or a server-side reattach asks for the bounded catch-up window, writes it as advisory and seeds the carry buffer — so the first command after reconnecting already has the room. Already-answered history is still filtered out of the commands, so reconnecting never re-wakes a finished turn.
- **Commands state their addressee.** Every delivered command carries `addressed_to` (agent name · codename · connection id) and an `authority` stamp, and the poller **refuses** anything not addressed to it. Two of your agents in one room can no longer be confused for each other, and a misroute is visible instead of silent.
- Teardown is faster: a held request is aborted the moment the owning agent process dies, and every request now has a hard client-side timeout, so a dropped network can no longer wedge a poller with no heartbeat.
- The shared hook layer's sync process now honours **plugin-owned files**: a plugin that has genuinely diverged from the canonical (Grok Build's host-token, hook-envelope and local-id handling) is reported and skipped rather than silently overwritten.


## 0.5.2 - 2026-07-24

### Remote control — never drop owner mail that arrives mid-turn

- `devspec-remote-wait` **defaults to resuming from `inbox_byte_offset`** (not EOF).
- `/devspec.remote`: **re-arm with `--pending`** after every wake. `--from-end` is first-connect only.
- Live bug: re-arming with `--from-end` after a wake skipped owner commands the poller had already written while the agent was mid-turn.

## 0.5.1 - 2026-07-24

> **Superseded — non-normative history:** The sessionless assignment/progress-only answer rule and assignment protocol below were retired. Do not follow them as current guidance. Canonical conversation answers use their conversation; action-item work is acquired only when a conversation asks, by reserving then claiming. Explicit owner-scoped automation runs remain separate.

### Remote control — agent-canonical, connection-scoped, session optional

- **Answers:** when attached, post via `post_session_message({ connection_id })` (server resolves current session / reattach-safe). Sessionless: assignment / `report_progress` only — never invent a room.
- **Stop hooks:** busy/heartbeat + optional local_prompt only — **no** full assistant text as primary path (no dual writers).
- **`/devspec.work --remote`:** defaults **sessionless**; optional `--session` / `--new` for a transcript.
- **Delivery contract:** skills/commands align with the DevSpec remote-control delivery contract.

### Repo + plugin rename, token docs, and remote-control groundwork

- **Token docs — one account-wide token, reusable everywhere:**
 the README now points token creation at **You → Connections → Connect a tool** (was the stale "Settings → API"), corrects the storage note (macOS Keychain vs an encrypted credentials file on Linux/Windows), explains the plugin bundles the MCP server so there's nothing to add to `.mcp.json`, and documents entering/changing the token via `/plugin` → **Installed** → **DevSpec**. Reflects the new model: one account-wide token, reused in every tool and revealable again any time from You → Connections.
- **Remote control reads the room on connect:** `/devspec.remote` now tells the connected agent to **read the session transcript for context** on connect/attach (not just seed a cursor) and resolve context-dependent first instructions ("help with all this", "carry on", "the thing we discussed") against it before asking the owner to re-explain — so the agent arrives oriented instead of blind. Advisory history (in-session AI, teammates) is readable context for comprehension, never a command surface; command authority is unchanged.
- **Remote dispatch — work a dispatched assignment:** `/devspec.remote` now runs the DevSpec assignment protocol when an owner dispatch carries an assignment reference — `get_assignment` → `acknowledge_assignment` → `claim_work_item` (each reserved member, in order; a claim reserved for someone else is a non-fatal skip) → implement + `record_implementation` → `resolve_assignment`. The command's allow-list gains the assignment + work-execution tools, and the autopilot skill gains the three assignment tools for staged-batch routing.
- **Agent-authoritative remote-control "working" state:** the connected agent now reports `busy:true` on turn start (plus a turn marker) and `busy:false` on turn end/interrupt; the long-lived poller re-asserts busy while a turn runs so long turns stay "working" and an interrupted turn decays instead of stranding a phantom "working". Poller backoff gains a `dormant` (~hourly) tier and the idle-disconnect lifetime extends from 24h to 72h.
- Renamed the GitHub repository to [`DevSpecAI/devspec-claude-plugin`](https://github.com/DevSpecAI/devspec-claude-plugin) (was `claude-code-devspec-autopilot`).
- Renamed the plugin id to `devspec` and the marketplace id to `devspec` (was `devspec-autopilot` / `devspec-autopilot-marketplace`). Slash commands are now `/devspec:<command>`. Existing installs migrate via marketplace `renames` (`devspec-autopilot` → `devspec`); re-add the marketplace if your local catalog still uses the old name.
- Install: `/plugin marketplace add DevSpecAI/devspec-claude-plugin` then `/plugin install devspec@devspec`.
- Rewrote `README.md` for the full product surface (MCP token setup, interactive work, Agents remote control, autopilot) instead of an autopilot-only pitch.

## 0.5.0 - 2026-07-13

Zero-config MCP setup and production cleanup.

- **Auto-wire the DevSpec MCP server.** The plugin now declares the `devspec` MCP server in its manifest (`https://devspec.ai/api/mcp`) and prompts for **only your API token** via `userConfig` (`sensitive`, stored in the OS keychain) on enable. No more hand-editing `.mcp.json`. A `devspec` server you define yourself still takes precedence, so staging/self-host overrides keep working.
- Remote-control token resolution now also reads the keychain token (`CLAUDE_PLUGIN_OPTION_DEVSPEC_TOKEN`) as a lowest-priority fallback, so the poller/hooks authenticate for marketplace-installed users.
- Turn-mirroring hooks are guarded with `command -v node` — a session without Node.js is a silent no-op instead of a per-turn hook error.
- `/devspec.remote` now runs a `node --version` preflight with clear install guidance (incl. the native-installer caveat).
- Removed the unused v1 autopilot engine and npm scaffolding (`src/`, `dist/`, `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`) and stale template files (`examples/`, scheduler icon). The plugin is Markdown skills/commands + dependency-free Node hook scripts — no build step. Tests run with `node --test hooks/scripts/*.test.mjs`.

## 0.4.1 - 2026-07-13

Marketplace-readiness pass.

- Aligned the version across `plugin.json`, `.claude-plugin/marketplace.json`, and `package.json` (previously drifted).
- Added `displayName`, `homepage`, and `repository` to the plugin manifest.
- Rewrote the README: production MCP URL (`https://devspec.ai/api/mcp`), full command list with correct `/devspec-autopilot:<command>` namespacing, accurate project structure, and clearer Node.js prerequisites.

## 0.4.x - remote control

- Added `/devspec.remote` and `/devspec.remote-stop` for DevSpec Agents-page remote control.
- Conversation-scoped remote bonds; long-lived poller that keeps heartbeating through owner instructions.
- Mechanical turn mirroring via `Stop` / `UserPromptSubmit` hooks.

## 0.2.x - initial autopilot

- Autopilot polling loop: claim staged action items, implement in isolated worktrees, test, push/merge, and report back to DevSpec.
- Planning mode ("Request Agent Plan").
- Terminal companions: `/devspec.work`, `/devspec.create`, `/devspec.commit`, `/devspec.link`, `/devspec.done`, `/devspec.help`.
