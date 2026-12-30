# Asking another agent

One agent can ask another for its opinion: "have Codex review this", or "get a second look from OpenCode". PolycarbonChat passes the question over and brings the reply back.

## Turn it on

1. Set up at least two agents.
2. Open **Settings → Chat** from the chat header's gear and turn on **Ask other agents**. This changes the `polycarbonchat.askAgents` setting.
3. Start a **new** chat, and tell the agent who to ask.

## What happens

- The question opens as its own chat, titled like **Claude Code asks: …**, where you can follow it. It does not take you away from the chat you are in.
- The agent that answers does not see the first chat. It gets only what the asking agent wrote.
- The asking agent can ask follow-ups in the same conversation.
- An answer that takes more than 45 seconds is collected with further calls, so long reviews work.
- **Stop** on the asking chat stops the other one too.
- Every question uses the other agent's quota. At most three can be waiting at once.

## What the other agent may do

It is for opinions, not for work:

| It tries to                              | What happens                                   |
| ---------------------------------------- | ---------------------------------------------- |
| Read files, search                       | Allowed                                        |
| Edit, delete or move a file              | Refused without asking you                     |
| Leave read-only mode                     | Refused; what it put in its plan is still sent |
| Ask you a question                       | Dismissed, so nothing waits on you             |
| Ask a third agent                        | Refused                                        |
| Run a command that needs your permission | You are asked, in its chat                     |

It is put in its own read-only mode (`plan`, or `read-only`), and an agent without one cannot be asked. It gets none of your MCP servers or the browser tools. That mode is the agent's own, not a sandbox: how strictly it holds back shell commands is up to the agent, and commands you have already allowed in its settings may run without a question.

The chat stays in read-only mode afterwards. Change the mode there if you want to carry on with it yourself.

## Which agents

The **asking** agent must accept a web MCP server (Claude Code, Codex, OpenCode and Oh My Pi do). The **answering** agent must have a read-only mode.

Tried with real agents: Claude Code, OpenCode and Oh My Pi, asking in several combinations. Codex is not yet tried.

## Limits

- Chats opened before you turned the setting on do not have the tools.
- OpenCode keeps one address for a tool server per folder. With the same folder open in two VS Code windows, a question from OpenCode may go to the window that opened a chat last.
