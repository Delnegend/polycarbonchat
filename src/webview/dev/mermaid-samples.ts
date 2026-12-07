/**
 * One example of every kind of Mermaid diagram, for the dev harness (they are all in its one chat).
 * All of them parse with the real Mermaid parser (checked against Mermaid 12.4.0), so a chart that fails to draw
 * later is a problem in the chat, not in the sample.
 */
export type MermaidSample = { name: string; code: string };

export const MERMAID_SAMPLES: MermaidSample[] = [
  {
    name: "Flowchart",
    code: `flowchart TD
    A[Start] --> B{Is it working?}
    B -- Yes --> C[Ship it]
    B -- No --> D[Debug]
    D --> B
    subgraph Release
        C --> E([Tag]) --> F[[Publish]]
    end
    classDef good fill:#d1fae5,stroke:#059669
    class C,F good`,
  },
  {
    name: "Flowchart, left to right with shapes",
    code: `flowchart LR
    db[(Database)] --> api{{API}}
    api --> ui(Rounded)
    ui --> cli>Flag]
    cli --> circle((Circle))
    circle -.-> dotted[Dotted link]
    dotted ==> thick[Thick link]`,
  },
  {
    name: "Sequence diagram",
    code: `sequenceDiagram
    autonumber
    participant U as User
    participant C as PolycarbonChat
    participant A as Agent
    U->>C: Send prompt
    C->>A: session/prompt
    loop Streaming
        A-->>C: session/update
        C-->>U: Render chunk
    end
    alt Needs permission
        A->>C: requestPermission
        C->>U: Ask
        U-->>C: Allow once
        C-->>A: selected
    else No permission needed
        A-->>C: tool_call_update
    end
    Note over A,C: Subagents use the same connection
    A-->>C: stopReason end_turn`,
  },
  {
    name: "Class diagram",
    code: `classDiagram
    class Agent {
        +String id
        +String name
        +start() void
    }
    class Session {
        +String id
        +TimelineItem[] items
        +prompt(text) void
    }
    class Subagent {
        +String title
        +cancel() void
    }
    Agent "1" --> "*" Session : opens
    Session o-- Subagent
    Subagent --|> Session`,
  },
  {
    name: "State diagram",
    code: `stateDiagram-v2
    [*] --> Idle
    Idle --> Running : prompt
    Running --> RequiresAction : permission request
    RequiresAction --> Running : answered
    Running --> Idle : end_turn
    Running --> Cancelled : cancel
    Cancelled --> Idle
    state Running {
        [*] --> Thinking
        Thinking --> Tooling
        Tooling --> Thinking
    }
    Idle --> [*]`,
  },
  {
    name: "Entity relationship diagram",
    code: `erDiagram
    CHAT ||--o{ MESSAGE : contains
    CHAT ||--o{ SUBAGENT : starts
    SUBAGENT ||--o{ MESSAGE : writes
    CHAT {
        string id PK
        string title
        string agentId FK
    }
    MESSAGE {
        string id PK
        string role
        text content
    }
    SUBAGENT {
        string id PK
        string title
    }`,
  },
  {
    name: "User journey",
    code: `journey
    title A day with PolycarbonChat
    section Morning
        Open the chat: 5: Me
        Pick a model: 4: Me
    section Work
        Wait for the agent: 2: Me, Agent
        Approve a command: 3: Me
    section Evening
        Review the diff: 5: Me`,
  },
  {
    name: "Gantt chart",
    code: `gantt
    title Release plan
    dateFormat YYYY-MM-DD
    section Build
    Scaffold :done, s1, 2026-11-01, 5d
    Chat UI :active, s2, after s1, 10d
    Subagents : s3, after s2, 4d
    section Ship
    Polish :crit, s4, after s3, 3d
    Release :milestone, m1, after s4, 0d`,
  },
  {
    name: "Pie chart",
    code: `pie showData
    title Where the time went
    "Reading code" : 35
    "Running tests" : 25
    "Editing" : 30
    "Waiting" : 10`,
  },
  {
    name: "Quadrant chart",
    code: `quadrantChart
    title Effort vs impact
    x-axis Low effort --> High effort
    y-axis Low impact --> High impact
    quadrant-1 Plan
    quadrant-2 Do first
    quadrant-3 Maybe later
    quadrant-4 Skip
    Subagents: [0.6, 0.8]
    Mermaid: [0.7, 0.5]
    Themes: [0.2, 0.7]
    Search: [0.3, 0.2]`,
  },
  {
    name: "Requirement diagram",
    code: `requirementDiagram
    requirement fast_reply {
        id: 1
        text: First token within a second
        risk: medium
        verifymethod: test
    }
    element chat_view {
        type: component
    }
    chat_view - satisfies -> fast_reply`,
  },
  {
    name: "Git graph",
    code: `gitGraph
    commit id: "scaffold"
    branch feature
    checkout feature
    commit id: "subagents"
    commit id: "ui"
    checkout main
    merge feature tag: "v0.2.0"
    commit id: "docs"`,
  },
  {
    name: "Mind map",
    code: `mindmap
  root((PolycarbonChat))
    Chat
      Timeline
      Composer
    Agents
      Claude
      OpenCode
    Settings
      Detail
      Icons`,
  },
  {
    name: "Timeline",
    code: `timeline
    title History of the project
    2026-10 : Idea
            : Name chosen
    2026-11 : Chat UI
            : Model picker
    2026-12 : Subagents
            : Mock host`,
  },
  {
    name: "Sankey diagram",
    code: `sankey-beta

Prompt,Reading,40
Prompt,Thinking,20
Reading,Editing,30
Reading,Answer,10
Thinking,Editing,20
Editing,Answer,50`,
  },
  {
    name: "XY chart",
    code: `xychart-beta
    title "Tokens per turn"
    x-axis [t1, t2, t3, t4, t5]
    y-axis "Tokens" 0 --> 10000
    bar [2500, 4000, 6500, 5000, 8000]
    line [2500, 4000, 6500, 5000, 8000]`,
  },
  {
    name: "Block diagram",
    code: `block-beta
    columns 3
    Webview Host Agent
    space:3
    block:group1:3
        columns 2
        Store Reducer
    end
    Webview --> Host
    Host --> Agent`,
  },
  {
    name: "Packet diagram",
    code: `packet-beta
    0-15: "Source Port"
    16-31: "Destination Port"
    32-63: "Sequence Number"
    64-95: "Acknowledgment Number"`,
  },
  {
    name: "Kanban",
    code: `kanban
  Todo
    [Write docs]
    [Release]
  In progress
    [Subagents UI]
  Done
    [Model picker]`,
  },
  {
    name: "Architecture diagram",
    code: `architecture-beta
    group editor(cloud)[VS Code]
    service webview(server)[Webview] in editor
    service host(server)[Extension host] in editor
    service agent(database)[Agent process]
    webview:R -- L:host
    host:R -- L:agent`,
  },
  {
    name: "C4 diagram",
    code: `C4Context
    title PolycarbonChat in context
    Person(user, "Developer", "Chats with coding agents")
    System(polycarbonchat, "PolycarbonChat", "VS Code extension")
    System_Ext(agent, "Coding agent", "Any ACP agent")
    Rel(user, polycarbonchat, "Uses")
    Rel(polycarbonchat, agent, "Talks ACP over stdio")`,
  },
  {
    name: "Radar chart",
    code: `radar-beta
    title Agent comparison
    axis speed["Speed"], cost["Cost"], quality["Quality"], context["Context"], tools["Tools"]
    curve a["Agent A"]{4, 3, 5, 4, 5}
    curve b["Agent B"]{5, 5, 3, 2, 3}
    max 5`,
  },
  {
    name: "Treemap",
    code: `treemap-beta
"src"
    "webview": 60
    "extension": 25
    "shared": 15`,
  },
];
