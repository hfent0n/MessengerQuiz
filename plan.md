# Messenger Quiz plan

A web game where a player uploads one Facebook Messenger chat and is quizzed on its contents.

- **Backend:** .NET 10 Minimal API
- **Frontend:** React, TypeScript and Vite
- **Storage:** none. Chats stay in memory and are never written to disk.

"Who said this?" from a single uploaded chat is built, in single player and [multiplayer](#multiplayer). Chats are [encrypted in the browser](#going-live), so the server can't read messages or names, and the app is [hosted on Google Cloud Run](#hosting). Everything else is under [Future work](#future-work).

## Running it

Start the API on port 5256:

```bash
dotnet run --project server/MessengerQuiz.Api --launch-profile http
```

Start the client on port 5173:

```bash
npm run dev --prefix client
```

Run the backend tests:

```bash
dotnet test MessengerQuiz.sln
```

Run the client tests:

```bash
npm test --prefix client
```

The `api-alt` and `client-alt` launch configurations run a second copy on ports 5257 and 5175. The client's `API_URL` variable points its `/api` proxy at a different API.

Limits are in `QuizOptions` and can be overridden through configuration, for example `Quiz__UploadsPerMinutePerIp=20`.

## What the export looks like

Measured against a real export of 64 chats and 102,779 messages.

| Finding | Design consequence |
|---|---|
| 1.27 GB total, but only 35 MB of chat HTML across 70 files | The browser sends only `message_*.html`, never media |
| The largest chat is under 15 MB of HTML | A single-chat upload fits comfortably in one request |
| 10,000 messages per file, newest first, up to 4 files per chat | All of a chat's pages are merged, then sorted by time |
| Median chat has 60 messages and 2 senders; only 10 chats have 500+ messages and 3+ senders | The server rejects chats too small to quiz on |
| About 80% of messages have no reactions, so many messages tie at any cut-off | Ties at the top 5% cut-off are broken randomly |
| 44% of top messages follow one or more messages from the same sender, and about 7% follow 3 or more | Questions show up to 3 earlier messages as context |
| About 1% of consecutive messages share a timestamp | Same-second messages keep their sending order |
| System lines look like normal messages ("X reacted ❤ to…", "joined the call"), roughly 680 found | They must be filtered out, or they give away the answer |
| 21 blocks have no timestamp, and all are group photo entries with only an image | The parser skips them because they aren't messages |
| Timestamps are in the export's language | `SentAt` is nullable, so another format doesn't reject the chat |
| About 10% of messages are photos, and 40% of photo messages got reactions | Photos can be questions too |
| Only about 38% of referenced photo files are in the download | Photo questions only use files the player's folder contains |
| One chat folder held 128 MB of photos, 432 MB of GIFs and 1.1 GB of video | Media can't be uploaded as part of a chat |
| The Nov 2026 export came as three zips of about 2.3 GB each. One chat's pages were in one zip, and its photos were split across all three (1,196, 1,468 and 542) | The browser reads every zip and merges each chat's files |
| Photos, GIFs and videos in the zips are stored uncompressed, and pages are deflated | Media is a byte range of the zip, so it's sliced out without copying, and videos stream from disk |
| In one chat, GIFs and videos were about 28% of media messages. Videos were up to 24 MB each and 1.1 GB in total | GIFs and videos are questions and context like photos |
| Videos are `<video src="…/videos/*.mp4">`, and images inside `videos/` are thumbnails | Only video sources count as videos |
| One chat's 11.8 MB of HTML gzips to 1.3 MB | Pages are gzipped before upload |
| Message text is always in the second inner `div` | Reading only that `div` excludes media captions and link previews |
| The participants header only appears on group chats | Participants come from message senders instead |
| Timestamps have no time zone | Treat them as local time |
| This export covers Dec 2022 to Dec 2023 only | Time-based questions are limited to the exported range |

### Reaction cut-off

Questions come from the top 5% of quizzable messages by reaction count. Quizzable means 30+ characters and not a system line or bare link.

| Chat size | Quizzable | Top 5% | Reactions at the cut-off | Messages with at least that many |
|---|---|---|---|---|
| 35,683 | 14,968 | 749 | 3 | 798 |
| 18,759 | 9,713 | 486 | 2 | 924 |
| 12,110 | 4,999 | 250 | 2 | 263 |
| 8,186 | 3,824 | 192 | 1 | 658 |

In 50 of 59 chats with quizzable messages, the top 5% is fewer than 50 messages, often 3 to 10. Small chats therefore use their top 50 messages instead.

### Earlier filter counts

Message counts passing the original filters, out of about 99,000 text messages (system lines excluded by an approximate, English-only pattern):

| Minimum length | Any reactions | 1+ reactions | 2+ reactions |
|---|---|---|---|
| 15 characters | 91,364 | 15,604 | 4,993 |
| 30 characters | 66,425 | 10,598 | 3,518 |
| 50 characters | 32,134 | 5,654 | 2,007 |

## Flow

1. The player chooses every zip from their export at once. The browser reads only each zip's file index and lists the chats found under `messages/<section>/<chat>/`, merging each chat's files across zips.
2. The player picks a chat. The browser gzips that chat's `message_*.html` files and posts them with the names of its photos, GIFs and videos. Media never leaves the device, and is read out of the zip only when a question shows it.
3. The server parses them, holds the result in memory and returns a secret chat ID.
4. The quiz sends that chat ID in a header on each request.

An unzipped chat folder can still be chosen instead. If it has no message pages directly inside it, such as `inbox` or `messages`, the browser shows an error and uploads nothing. If the zips hold no chats, for example a JSON export, the browser says so. If a chat is too small to quiz on, the server says so and the player can choose another.

## API

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/chats` | Upload one encrypted chat |
| `GET` | `/api/questions/who-said-this` | Get the next question |
| `POST` | `/api/rooms` | Create a multiplayer game from the chat in `X-Chat-Id` |
| `POST` | `/api/rooms/{code}/players` | Join a game in its lobby |
| WebSocket | `/api/rooms/hub` | Play a game live, through SignalR |
| `DELETE` | `/api/chats/current` | Wipe the chat from memory |
| `GET` | `/api/health` | Check the server is up, and which commit it runs, for deploys |

Any other path outside `/api` returns the built client's `index.html`, so game links and `/privacy` load the app when it's hosted.

The `GET` and `DELETE` routes identify the chat with an `X-Chat-Id` header. The ID is 256 random bits and acts as a password, so it stays out of URLs, where it would reach browser history and request logs.

### `POST /api/chats`

JSON, usually gzipped, which the server detects from its first two bytes. The browser parses the chat and seals everything readable before sending it. See [Going live](#going-live).

```json
{
  "title": "<sealed>",
  "people": "<sealed>",
  "personCount": 4,
  "messages": [
    { "sender": 2, "sentAt": 1709300000, "reactions": 3, "media": 0, "quizzable": true, "system": false, "sealed": "<sealed>" }
  ],
  "automated": [5]
}
```

`automated` lists the people the browser recognised by name as Messenger's automated accounts, Meta AI and Live Updates. It's optional.

A message's place in the list is its position, which its sealed box is bound to. `sentAt` is seconds since 1970, or null.

```json
{ "chatId": "6f1c...", "eligibleCount": 2140 }
```

| Status | When |
|---|---|
| `201` | The chat was stored |
| `400` | The body isn't a chat, a gzip stream is corrupt, a sender is out of range, a count is negative, a time is outside 2000 to 2100, or a sealed box isn't base64url of a plausible length |
| `400` | The chat has no messages, or more than 300,000 |
| `413` | The upload is over 20 MB, or over 40 MB once decompressed |
| `422` | The chat has fewer than 2 senders or too few eligible messages |
| `429` | The IP address has hit the upload rate limit |
| `503` | The server's memory cap is reached, or too many uploads are already being read |

### The demo chat

A made-up chat, "Flat 4B", so people without a Facebook export can try the game. It's `client/src/chat/demo-chat.json`, and goes through the same encryption and upload as a real chat, so the server can't tell it apart. Each message has a sender, text or media, reactions, and either an `at` time or `after`, the minutes since the previous message. Its three photos are SVGs in `client/public/demo/photos`, and they still show after a refresh, unlike a player's media.

### `GET /api/questions/who-said-this`

`?selection=random` takes questions from a random sample instead of the most reacted. See [Random messages](#random-messages).

```json
{
  "position": 1042,
  "sealed": "<sealed>",
  "mediaCount": 1,
  "context": [
    { "position": 1040, "sealed": "<sealed>", "mediaCount": 0 },
    { "position": 1041, "sealed": "<sealed>", "mediaCount": 1 }
  ],
  "options": [0, 3, 1, 2],
  "answer": 3,
  "reactions": 3
}
```

Options and the answer are people's numbers. The browser opens the boxes and shows names from its own copy of the people list.

Wrong answers only come from people who sent at least one eligible message, so someone who never features is never offered. Automated accounts are picked as wrong answers 20 times less often than people, but are still the answer to their own messages.

| Status | When |
|---|---|
| `200` | A question was returned |
| `204` | Every eligible message has been asked |
| `401` | The `X-Chat-Id` header is missing or unknown, or the chat has expired |

The answer is in the response so the client can mark it. That's fine for a casual single-player game, even though it's visible in dev tools.

## Multiple users

Each upload gets its own random chat ID, and that ID is the only thing separating users. There are no accounts, and no endpoint lists chats. If two friends upload the same chat, they get separate copies with separate IDs.

ASP.NET handles requests in parallel, so the shared parts need these protections:

| Risk | Protection |
|---|---|
| The ID leaks through URLs or logs | Send it in the `X-Chat-Id` header |
| Two tabs corrupt or repeat the asked-message list | Lock per chat around choosing a message and recording it |
| Large uploads exhaust memory and crash the server, wiping every chat | Cap total stored chat size, 192 MB by default to suit a 512 MB instance, and return `503` when full |
| Simultaneous uploads use too much memory at once | Read at most 2 uploads at once and return `503` beyond a short queue |
| One client floods uploads | Limit each IP address to 5 uploads per minute and return `429` |

The limits are configuration values, so they can be tuned without code changes.

Stored messages never change after upload, so they can be read in parallel without locking.

## Build steps

### 1. Scaffold

```
MessengerQuiz/
  your_activity_across_facebook/    git-ignored, never committed
  server/MessengerQuiz.Api/
  server/MessengerQuiz.Tests/
  client/
  plan.md
```

- Add `your_activity_across_facebook/` to `.gitignore` before the first commit.
- Vite proxies `/api` to the backend during development.

### 2. Ingestion

- `IChatParser` with an `HtmlChatParser` built on AngleSharp, leaving room for JSON later.
- Domain types:
  - `Chat(Id, Title, Participants, Messages)`
  - `Message(Id, Sender, Text, SentAt?, Reactions, HasMedia)`
  - `Reaction(Emoji, Reactor)`
- Keep all CSS selectors in one place. Classes like `_a6-i` are auto-generated and could change in future exports.
- Keep line breaks from `<br>` and decode HTML entities.
- Split reactions with `StringInfo`, because some emoji are several code points.
- Merge pages, then sort by `SentAt`.

### 3. Upload and chat storage

- `POST /api/chats` validates the files, parses them and stores the chat.
- `ChatStore` wraps `IMemoryCache` with a 2-hour sliding expiry and a `SizeLimit` for the total memory cap.
- Each entry is a `ChatSession`: the read-only `Chat`, the asked message IDs and a lock.
- `DELETE /api/chats/current` removes it immediately.
- The chat ID is a random GUID, so it can't be guessed.
- ASP.NET's rate limiting middleware handles the per-IP upload limit.
- A `ConcurrencyLimiter` wraps form reading and parsing, because it returns `503` where the middleware's one rejection code returns `429`.
- `ExpiredChatSweeper` removes expired chats every minute, because the cache otherwise only does this when it's accessed.

### 4. Message selection

- Candidates are messages with 30+ characters, excluding system lines, link-only messages and media-only messages.
- The pool is the top 5% of candidates by reaction count, or the top 50 if that's larger, capped at the number of candidates.
- Ties at the cut-off are broken randomly.
- Each question includes up to 3 earlier messages from the same sender, oldest first. The run stops at another sender, a system line, or a gap over 5 minutes. Media-only messages appear as a placeholder.
- Context messages are marked as asked, because a player who has seen them knows who sent them.
- Photo, GIF and video messages are quizzable without text, as long as the file is in the player's export. The folder in the path says which kind it is. They're ranked with text messages and make up at most about 16% of questions in your chats.
- Pick a random sender first, then one of their messages. Otherwise the most talkative person is nearly always the answer.
- Track asked message IDs per chat so questions don't repeat. Choosing a message and recording it happen under the chat's lock, so the two steps can't interleave.

### 5. Question generation

- `IQuestionGenerator`, so future question types plug in the same way.
- `WhoSaidThisGenerator` picks up to 4 options: the real sender plus random other senders from the chat.
- Shuffle the options so the answer's position gives nothing away.

### 6. React front end

Two screens:

1. **Select a chat:** a zip picker that lists the export's chats with a search box, or a folder picker for one unzipped chat. Clear errors for zips with no chats, a wrong folder or a rejected chat.
2. **Quiz:** the message with any earlier context, a button per option, feedback with the answer, a running score and a next button.

A "wipe my chat and exit" button calls the delete endpoint.

The chat ID is kept in `sessionStorage`, so it survives a refresh but is cleared when the tab closes.

### 7. Tests

- Parser tests against a hand-written fixture covering plain text, reactions, media, a group photo block, an unreadable timestamp and multiple pages.
- Selector tests for thresholds, the fallback, exclusions and non-repetition.
- Generator tests confirming the answer is always among the options.
- An API test for the upload-to-question path.
- Isolation tests confirming one chat ID can't reach another chat, and a missing or wrong ID returns `401`.
- A concurrency test confirming parallel question requests on one chat never repeat a message.
- Limit tests for the memory cap and upload rate limit.
- Gzip tests for a gzipped upload, the decompressed size limit and corrupt data.
- Client tests for merging chats across zips, duplicate files, sections and which media count, plus reading pages and slicing stored media out of a real zip.
- A manual check against the real export, run locally only.

## Decisions

| Decision | Why |
|---|---|
| One chat per upload | Only the chosen chat leaves the device, and the API is simpler with no session layer |
| Top 5% by reactions, with a floor of 50 | Strict 5% would leave most chats with only a handful of questions |
| Context is the same sender's run only | It answers "what were they talking about?" without giving away other people's replies |
| Photos, GIFs and videos are shown from the player's own files | No upload size problem, no extra server memory, and no media or its location data leaves the device |
| Voice messages and stickers stay as placeholders | A voice gives the answer away, and stickers are shared images rather than something the sender made |
| Media isn't restored after a refresh | Browsers can't keep file access across reloads, so photos show a note asking the player to choose the chat again |
| Player chooses the export's zips, then a chat | A chat's photos are split across zips, and players don't have to unzip gigabytes to find one folder |
| Zips are read in the browser with `@zip.js/zip.js` | It reads only the index and the entries needed, so multi-gigabyte zips aren't loaded into memory. It's loaded only when zips are chosen |
| Pages are gzipped, not parsed in the browser | Gzip makes uploads about 9 times smaller while the server keeps the only parser. Sending parsed JSON would be smaller still, but the server would have to trust the client's parsing |
| All of a chat's photo names are sent | They're a small part of the upload, and the server keeps only those the pages mention |
| Chats are held in memory only | Private messages should not be stored |
| 2-hour idle expiry, rather than the server's lifetime | A long-running server would otherwise hold everyone's messages indefinitely |
| Message text is never logged | Logs are written to disk, which would break the no-storage rule |
| Multipart uploads are buffered in memory | ASP.NET writes uploads over 64 KB to temp files by default, which would break the no-storage rule |
| Cached chats are never evicted to make room | A new upload gets `503` rather than deleting an active player's chat |
| Answer buttons, not free text | Typed names would need fuzzy matching |
| Answer returned with the question | Simplest option for a casual game |
| Test fixtures are hand-written | Real messages must never enter the repository |
| Chat ID in a header, not the URL | The ID acts as a password, and URLs reach browser history and request logs |
| A secret ID rather than accounts | A short-lived game doesn't justify storing user identities |
| One server instance | Chats exist only in the memory of the instance that received them |
| Keep the .NET server, rather than running everything in the browser | Multiplayer needs a server to share questions and scores between players' devices, and heavier games such as sentiment analysis may need server-side processing |
| Multiplayer media is relayed through the server, encrypted | It works on every network, unlike direct browser-to-browser WebRTC, which fails on some mobile, work and public networks without a paid relay. The server only sees sizes, at the cost of media leaving the host's device in encrypted form |
| The server scores multiplayer answers | Sending answers with questions lets players read them in developer tools |
| Ready step after each reveal, with disconnected players skipped | Players get time to react to the message, and a player who leaves can't stall the game |
| A built-in demo chat | Recruiters and other visitors can try the game without requesting a Facebook download |
| No pseudonyms or encryption yet | Readable names and text make debugging much easier while the game is built. See [Privacy](#privacy) under future work |
| Encrypt in the browser before the hosted site takes real chats | A public server would otherwise hold strangers' readable private messages. Chosen over pseudonyms, which leave text readable, and over hardening alone |
| Sealed boxes are bound to position, not sender | In multiplayer, players open questions before the reveal. Binding the sender would let a player find the answer by testing it in dev tools |
| Keys live in `sessionStorage` | Like the chat ID, they survive a refresh, stay in the tab and go when it closes |
| No demo-only mode | The server can't tell an encrypted demo from a real chat, so it couldn't enforce it. Encryption replaced it |
| Google Cloud Run rather than AWS | It scales to zero, supports WebSockets and has a lasting free allowance. On AWS, every way to run this either costs money after the free plan's credits run out or means managing a server |
| A function that turns billing off, not just a budget | Google Cloud budgets only send alerts, so a function makes the budget a hard cap |
| GitHub Actions with Workload Identity Federation | The code is already on GitHub, Actions is free for public repositories, and no long-lived Google key exists to leak |
| Deploy after CI, from `workflow_run` | A broken commit is never deployed, and CI's checks aren't repeated in the deploy |
| One container serving client and API | One service to deploy, and no cross-origin requests between the client and the API |

## Multiplayer

Built. Up to 8 people play 10 "Who said this?" questions from one chat, each on their own device, with live scores.

### Flow

1. After choosing a chat or the demo, the player picks **Single player** or **Multiplayer**. Single player is the current game.
2. For multiplayer, the host enters their name and a time limit per question: 10, 20, 30 or 60 seconds, defaulting to 20.
3. The server creates a room and returns a link such as `/play/k7f3q9xw2m`. The host sees it with a copy button and a warning: "Anyone with this link will see messages from this chat. Only share it with people in the chat."
4. Other players open the link, enter a name and appear in the lobby. Joining is only possible in the lobby. After the game starts, the link shows "This game has already started".
5. The host presses **Start** once at least one other player has joined.
6. Every player sees the same question and a countdown. A player is finished when they answer or their time runs out.
7. When everyone is finished, the reveal shows the right answer, what each player picked and the points they scored. Each player presses **Ready**, and the next question starts when every connected player is ready.
8. After the last question, a results screen shows the ranking and a **Rematch** button for the host, which starts 10 new questions from the same chat with the same players.

Each player has a score bar that fills towards the most points possible in the game, so bars can be compared at a glance.

### Rules

- **Questions:** 10 per game, or as many as the chat has if fewer. They're chosen when the game starts, with the same selection as single player. A room keeps its own record of what's been asked, so it doesn't use up the host's single-player questions, and a rematch avoids questions from earlier games in that room.
- **Media:** relayed from the host's browser, encrypted. See [Media relay](#media-relay). Without the host's files, such as after the host refreshes, media questions are left out.
- **Scores during a question:** other players' scores and ranking leave out that question's points until the reveal, so a rising score can't show who got it right. Players can see who has answered, but not what.
- **Scoring:** a wrong answer or no answer scores 0. A right answer scores 500 points plus up to 500 more for speed, falling in a straight line from the moment the question appears to the deadline. Ties are broken by total answer time.
- **Names:** trimmed, 1 to 20 characters, letters and digits only, with single spaces between words. Unicode letters are allowed, so names such as "José" work. Control characters and invisible characters are rejected. Names must be unique in the room, ignoring case. React escapes names when it shows them, so they can't inject HTML.
- **Players:** up to 8, including the host.

### Media relay

Built. Photos, GIFs and videos in multiplayer go from the host's browser to the other players through the server, encrypted with the game link's key.

1. **Start:** the host's browser starts the game with `Start(includeMedia)`, true when it has the chat's files. Without them, media questions are left out as before.
2. **The server asks for files:** the host's view gets `mediaRequests`, listing each message in the game with media, its sealed box and how many files it has. Context messages are included.
3. **The host's browser sends them:** it opens each box, seals each file's bytes with the label `media:<position>:<index>` and uploads them one at a time with `PUT /api/rooms/{code}/media/{position}/{index}`, sending its player token in `X-Player-Token`. A file it doesn't have, or one over 8 MB, is sent empty, so players stop waiting.
4. **Players fetch them:** `GET` on the same address returns the sealed file for the current question or an earlier one. It returns `404` while the file hasn't arrived, so the browser retries for up to 30 seconds, and `410` if the file won't come. The browser opens the file and shows it like the player's own.

- **Labels:** a file only opens at its own message and place, so the server can't swap files.
- **Limits:** 8 MB per file, 32 MB per room and 96 MB across the server, in memory only, gone with the room. Only the host can upload, and only files the game needs. Only players in the room can fetch, and not for questions they haven't reached.
- **The question timer** starts whether or not the media has arrived. The host's browser sends everything at the start, so it's usually there by the time it's needed.

### Removing players

Built. Before the game starts, the host can remove any other player from the lobby with the **Remove** button beside their name. The hub method is `Remove(playerId)`.

- **The removed player** gets a `removed` event and sees "The host removed you from this game." Their seat's token is recorded, so reconnecting or refreshing shows the same message, and their connection can't act in the room.
- **Their chat messages are deleted,** which helps with spam.
- **Not allowed:** removing anyone after the start, the host removing themselves, or anyone else removing players.
- **Their name is free again.** They can still join again with the link under a new name, since there are no accounts to recognise them by. The host can start a new game for a new link and key.

### Game length

Built. The host picks 5, 10 or 20 questions, or **Endless**, when creating the game. The default is 10.

- **Endless** takes every text question the chat has left and keeps going until they run out, or until the host presses **End game and declare the winner**. That button shows only for the host, only in endless mode, and only after a reveal, so nobody's answer to an open question is lost. The hub method is `Declare`.
- **The header** shows "Question 3" instead of "3 / 10".
- **Score bars** fill relative to the questions asked so far.
- **The lobby** shows the chosen length from the view's `questionLimit`, since questions aren't picked until the start.
- **`POST /api/rooms`** takes an optional `questionCount`, one of `Quiz:QuestionCounts`, or `endless: true`. The room view has an `endless` flag, and its `questionCount` is how many questions the chat can still give.

### Chat and quick reactions

Built. Players can chat and react at any time, including during questions, by choice: it's a social game, so giving away an answer is up to the players.

- **Encrypted chat:** a message is sealed in the sender's browser with the game link's key, labelled `chat:<player ID>`. The server can't read it, and can't pass it off as another player's, because it wouldn't open under their label.
- **Kept in memory:** the room keeps the latest 50 messages and includes them in each player's view, so a refresh or late joiner sees them. They go when the room ends.
- **Limits:** messages up to 200 characters, sealed into at most 1,600. Each player gets 5 messages per 5 seconds, and 6 reactions per 3 seconds. Reactions over the limit are dropped quietly.
- **Quick reactions:** 😂 🔥 😮 😭 👏 🤔. The server only accepts these, sends them to everyone in the room as a `reaction` event and keeps nothing. They float up the screen with the sender's name, or fade in place for people who prefer reduced motion.
- **Hub methods:** `Chat(sealed)` and `React(emoji)`, each returning an error or null.

### Server

- **SignalR hub** at `/api/rooms/hub`, built into ASP.NET, for real-time events: player joined or left, game started, question started, player answered, reveal, player ready and game over.
- **The server runs the game.** Rooms are held in memory alongside their chat, with the players, the questions, the answers, the scores and the deadlines. Each room has its own lock, as chats do.
- **Answers stay on the server.** Questions are sent without their answer. The server scores each guess and sends the answer only at the reveal, so nobody can read it in developer tools.
- **The server owns the timer.** Each question carries its deadline. The server allows about 1 second of slack for network delay, then ends the question itself, so a player in a background tab or with a dropped connection can't stall the game.
- **Room codes** are random and unguessable, about 10 characters from an unambiguous alphabet, giving roughly 50 bits. They're separate from the chat ID, which never appears in a link. Joining is rate-limited per IP address.
- **Player tokens:** joining returns a secret token, kept in `sessionStorage`. After a refresh or a dropped connection, the token puts the player back in their seat with their score.
- **Disconnects:** a disconnected player's questions time out as wrong. Disconnected players don't hold up the Ready step. If the host disconnects, the game carries on.
- **Ending a game:** wiping the chat ends the room, and every player sees "The host ended the game". Rooms otherwise expire with their chat. `ChatStore` raises `Removed` when a chat is wiped or expires, and `GameService` ends that chat's rooms. Playing counts as using the chat, so it doesn't expire mid-game.
- **Endpoints:** `POST /api/rooms` takes `{ name, timeLimitSeconds }` and the host's `X-Chat-Id`. `POST /api/rooms/{code}/players` takes `{ name }`. Both return `{ code, playerToken }` and share a rate limit of 20 per minute per IP address. A chat can have up to 5 games at once.
- **Hub methods:** `Connect(code, token)`, `Start()`, which is also used for a rematch, `Answer(option)` and `Ready()`. Each returns an error to show, or null. After every change, each player gets their own `room` event, which has a version number so the client can ignore updates that arrive out of order.
- **Time in tests:** timers use .NET's `TimeProvider`, so tests can move the clock forward instead of waiting.

### Client

- **Routing.** A join link has to open the join screen instead of the home screen, so `routes.ts` reads `location.pathname` and shows the game for `/play/<code>`. Players who haven't joined from that tab choose a name first. A routing library isn't needed for one route. In production, whatever serves the client must return `index.html` for `/play/...` paths too. Vite already does this in development.
- **Screens:**
  - mode choice
  - host setup, with name and time limit
  - lobby, with the link, the players and Start
  - join, with a name
  - question, with the countdown and score bars
  - reveal, with everyone's picks, points and Ready
  - results
- **Score bars** sit beside the question on wide screens and above it on phones, labelled with each name and score.

### Tests

- Integration tests that drive real SignalR connections through `WebApplicationFactory`. They cover:
  - a two-player game from start to finish
  - eight players
  - joining after the start
  - a full room
  - duplicate and invalid names
  - an answer after the deadline
  - a timeout that scores 0
  - reconnecting with a token
  - Ready with a disconnected player
  - a rematch
  - wiping the chat mid-game
- Checks that questions never include the answer before the reveal, and that a guessed room code can't be joined.
- Unit tests for scoring at the start of a question, halfway through and at the deadline, and for the tie-breaker.

### Hosting

- WebSockets must pass through any reverse proxy, with a fallback to long polling, which SignalR handles.
- Rooms live in one server instance's memory, like chats. Scaling past one instance would need sticky sessions or a SignalR backplane.

## Hosting

Built, including CI/CD. Step-by-step setup is in [`deploy/README.md`](deploy/README.md). The site took only the demo chat until browser encryption was built.

- **Container:** a multi-stage [Dockerfile](Dockerfile) builds the client with Node, publishes the server with the .NET SDK, and runs both from Microsoft's chiseled ASP.NET image. That image has no shell or package manager and runs as a non-root user. The `-extra` variant includes ICU, which player-name normalisation needs.
- **Serving the client:** the server serves `wwwroot` with static files and falls back to `index.html` for any other path outside `/api`. Hashed files under `/assets` are cached for a year. Everything else, including `index.html`, is sent with `no-cache`, so a redeploy never leaves a page asking for deleted scripts.
- **Security headers** on every response: a Content Security Policy allowing only this site's own scripts, styles and connections, plus `nosniff`, `DENY` framing, `no-referrer` and a restrictive `Permissions-Policy`. Game connections from another origin are refused.
- **Port:** the server listens on `PORT` when the host sets it.
- **Visitor addresses:** `Quiz:TrustForwardedHeaders` reads the last `X-Forwarded-For` address, the one Cloud Run's proxy adds, so rate limits apply per visitor. Earlier addresses can be faked, so they're ignored. It must stay off when the server can be reached directly.
- **Cloud Run settings:** at most 1 instance, scaling to 0, 1 CPU, 512 MB and a 60-minute request timeout for multiplayer WebSockets. The app runs as a service account with no permissions.
- **What gets uploaded:** `.gcloudignore` and `.dockerignore` leave out export folders and zips, packages, build output and tests.
- **Billing cap:** a budget publishes alerts to Pub/Sub. A Node function in [`deploy/billing-cap`](deploy/billing-cap) unlinks the project from billing once the cost reaches the budget. Its service account only has Project Billing Manager. Billing data lags by hours, so spending can overshoot slightly.
- **Image storage:** a cleanup policy keeps the 3 latest images, to stay within the free allowance.
- **Pages open during a deploy:** built files are replaced on each deploy, so a page loaded before it can't fetch the zip reader, which loads on demand. The page reloads itself once on Vite's `vite:preloadError` event, at most once a minute so an outage can't loop. Otherwise it asks the player to refresh.
- **Scanning:** Dependabot opens weekly update pull requests for NuGet, npm, GitHub Actions and the Docker images. CodeQL scans C#, TypeScript and the workflows on pull requests, pushes to `main` and weekly.
- **CI:** [`ci.yml`](.github/workflows/ci.yml) runs on pull requests and pushes to `main`, as four parallel jobs: server tests, client lint, tests and build, the billing cap's tests, and a Docker build.
- **CD:** [`deploy.yml`](.github/workflows/deploy.yml) runs when CI passes on a push to `main`, or by hand. It deploys the commit CI checked, not whatever `main` points to by then. It builds the image, pushes it to Artifact Registry tagged with the commit, deploys it with the settings kept in the workflow, and waits until `/api/health` reports that commit as `version`, from `APP_VERSION`. Deploys run one at a time and are never cancelled halfway.
- **Signing in from GitHub:** Workload Identity Federation swaps GitHub's OIDC token for a short-lived Google token, so no key is stored. The provider only accepts this repository's numeric ID on `refs/heads/main`. The ID can't be reused the way a renamed repository's name can. The `github-deployer` account can only deploy Cloud Run revisions, run them as `messenger-quiz-run`, and push to the image repository.
- **Tests:** server tests for the health check and its version, security headers, the origin check, unknown API paths, game links and cache headers, and per-visitor rate limits with faked addresses. The billing function's alert handling has `node --test` tests.

## Random messages

Built. After choosing a chat, the player picks **Most reacted**, the default, or **Random**, for both single player and multiplayer.

- **Most reacted:** the existing pool, the top 5% of messages by reactions with a floor of 50.
- **Random:** any message that can be a question, whatever its reactions, as long as it **ends its run**: the next message is from someone else, is a system line, comes more than 2 minutes later, or there isn't one. The run's earlier messages are its context, so a random question shows the conversation that led up to it, never a message cut off mid-run.
- **Fairness:** the sender is still picked first, so the chattiest person isn't the answer most of the time. Wrong answers come from people who sent a message in the pool being used.
- **API:** `?selection=random` on the question endpoint, and `selection: "random"` when creating a room. The room view has `selection`, and the lobby shows it.
- **Tests:** run endings, the random pool ignoring reactions and skipping mid-run messages, options from the random pool, an upload of runs of three where every random question is a run's last message with two messages of context, and unknown selections rejected.

## Yearly round-up

A slideshow of the most-reacted messages in a year or a date range. It runs entirely in the browser, so there's no upload, server limit or encryption involved. The player chooses it before choosing a chat, because the quiz uploads as soon as a chat is chosen. The chat is held in the tab's memory, so a refresh loses it.

### Choosing moments

- Any message with text or available media, and at least one reaction, can be a moment. The quiz's 30-character minimum doesn't apply, because about half of top messages are shorter or have no text.
- Messages are taken in order of reactions. A month gets at most twice its even share of slides, until no other month has any left. Ties go to the month with the fewest slides.
- A message joins an existing slide when its context reaches into it, up to 10 messages.

### Choosing context

The HTML export has no reply links (checked across 60,455 messages), so `replyContext.ts` scores up to 12 earlier messages within 30 minutes. The slide starts at the earliest one scoring 2 or more, and shows everything in between.

| Signal | Points |
|---|---|
| Within 2 minutes of the next message | 1 |
| Part of the sender's own run, with gaps up to 2 minutes | 3 |
| The last message from someone else before that run | 3 within 5 minutes, 2 within 10, otherwise 1 |
| Someone else's question | 2 |
| Has a photo, GIF or video | 2 |
| Has at least 2 reactions, and half as many as the top message | 2 |
| Latest message from someone the top message names | 4 |
| Shares an unusual word with the top message | 4 |
| The top message is under 30 characters, or starts with a word like "he" or "because" | 2 |
| Each message further back | -0.5 |
| Each 10 minutes earlier | -1 |

These weights are judgement calls, tested on made-up conversations. The word lists are English only.

## Going live

Built. The hosted site takes real chats, with **message text and people's names encrypted in the browser**, so the server can't read them. Where future text-based games run, in the browser or on the server with consent, is decided when the first one is planned.

### What the server sees

| Data | Before | Now |
|---|---|---|
| Message text | Readable | Encrypted |
| People's names, as senders, reactors and options | Readable | Encrypted. The server sees only numbers: person 0, person 1 and so on |
| Chat title | Readable | Encrypted |
| Reaction emoji and who reacted | Readable | Encrypted. The server sees only how many |
| Media file names | Readable | Encrypted. The server sees only how many |
| When each message was sent | Readable | Still readable, since it's needed for context runs |
| Message order, and which person sent each one | Readable | Still readable, as numbers |
| Whether a message can be a question | Worked out by the server | Worked out by the browser and sent as a flag |
| Player's IP address and multiplayer player names | Readable | Still readable |
| Which people are Meta AI and Live Updates | Readable | Sent as numbers, so they're rarely offered as options |

### Design

1. **Parsing happens in the browser.** `client/src/chat/parseChat.ts` is a port of the old server parser, using `DOMParser` with the same selectors. Its tests run in vitest with jsdom. The server parser and AngleSharp were removed.
2. **The browser decides eligibility.** `systemMessages.ts` holds the length, system-line and link rules. The browser sends `quizzable` and `system` flags, and the server keeps the selection rules: reaction ranking, balancing by sender and context runs.
3. **Encryption** in `sealing.ts` uses AES-GCM with a 256-bit key from Web Crypto, made per chat:
   - **One sealed box per message:** text, reactions with names, and media paths, with a random 96-bit IV. Names and title are sealed the same way.
   - **Labels:** each box is bound by additional authenticated data to a label: `title`, `people` or `message:<position>`. The server can't move text to another message or alter it, because opening would fail.
   - **Not the sender:** boxes aren't bound to the sender, because in multiplayer players open questions before the reveal. See [Decisions](#decisions).
4. **The upload,** built in `sealChat.ts`, holds per message the sender number, time, reaction count, available media count, flags and sealed box. Media the player doesn't have is left out before sealing. The server checks counts, ranges, sizes and base64url, but can't check the text.
5. **Questions** carry positions, numbers and sealed boxes. `openQuestion.ts` opens them, and names come from the people list kept in the tab.
6. **Keys:**
   - **Storage:** keys are kept in `sessionStorage` as base64url and deleted on wipe or leave.
   - **Multiplayer:** the host's game link carries the key after `#`, as in `/play/<code>#k=<key>`. Browsers never send that part to the server, and `Referrer-Policy: no-referrer` keeps the page address out of other requests. Players open the room's sealed people list and questions with it.
   - **Missing key:** a link without the key shows "This link is incomplete".
7. **The demo** ships with the client and is encrypted and uploaded like any chat. `POST /api/chats/demo`, `/api/config` and demo-only mode were removed.
8. **Media** still never leaves the device. The browser maps the sealed media paths back to its own files.

### Hardening

- **Security headers and same-origin game connections:** see [Hosting](#hosting).
- **Tokens:** player tokens are compared in constant time.
- **Chat IDs:** 256 bits from `RandomNumberGenerator`.
- **Limits sized for a 512 MB instance:** 20 MB uploads, 40 MB decompressed, a 192 MB chat cache, 300,000 messages and 100,000-character sealed boxes. Not yet checked against real memory use.
- **Dependency checks:** Dependabot and CodeQL.

### Consent and transparency

- **A privacy page** at `/privacy` states what the server can and can't read, how long it keeps chats, how multiplayer keys work, and what encryption doesn't protect against.
- **A consent box:** the player confirms they're in the chat and will only share links with people in it. The zip and folder pickers stay disabled until it's ticked. The demo doesn't need it.
- **The README's privacy section** is rewritten for the hosted site.

### Tests

- **Client:**
  - the parser port
  - the text rules
  - sealing: opening, a box never containing its text, refusing moved, changed or wrong-key boxes
  - the upload, which must contain none of the chat's names, title, text or emoji
  - the demo chat
  - game link keys
- **Server:**
  - upload validation, with a table of broken uploads
  - sealed boxes returned exactly as uploaded
  - selection and questions with fake sealed boxes
  - multiplayer views carrying sealed people and questions
- **Browser, with the production build on one server:**
  - the demo and a synthetic export zip, where the upload and question responses held none of the names or text
  - a photo question shown from the zip under the Content Security Policy
  - a link without its key refused
  - a two-tab multiplayer game decrypting with the key from the link
  - no console errors

### Limits that stay

- **The server serves the code.** A dishonest operator could serve code that leaks the key. Open source code and the network tab let players check what's sent. Confidential computing would be the next step.
- **Timing and lengths are visible.** The server sees who talked when, how much, and roughly how long each sealed message is. Padding text to length buckets would blur lengths.
- **The server is trusted for who sent what.** It needs to know which numbered person sent each message to run the quiz.
- **Large chats are parsed and sealed on the main thread,** which may pause the page briefly. A web worker would avoid that.
- **Server-side text analysis is ruled out** unless a game asks for consent.

## Future work

### Question types

Each is a new `IQuestionGenerator`, scoped to the uploaded chat.

| # | Question | Notes |
|---|---|---|
| 2 | When did they say that? | Needs `SentAt`. Multiple-choice dates or a closeness score. Skip messages with no timestamp. |
| 3 | How long ago was the last use of [word]? | Needs a word index and a way to pick interesting words. |
| 4 | Who used [word] the most? | Same word index. Filter out stop words, and require a clear winner. |
| 5 | Who sent the most messages? | Simple count per sender. Only one question per chat, so vary it by month or year. |
| 6 | Who received the most reactions? | Total reactions on each sender's messages. Consider a per-message rate as a variant. |
| 7 | How many reactions did this message get? | Numeric guess, scored by closeness. Sample from messages with reactions, since most have none. |
| 8 | Which of two messages had more reactions? | Pick pairs with different counts. |
| 9 | Whose sentiment profile is this? | Compute sentiment per sender and show it without the name. See below. |

**Sentiment (question 9):** run it locally, with a lexicon such as VADER or an ML.NET model. Sending messages to a third-party AI API would conflict with the privacy goal, so that option would need explicit player consent.

### Ingestion

- JSON export support through a second `IChatParser`.
- Restoring media after a refresh, for example by asking for the zips again without a new upload.
- Showing chat titles in the chat list. The list uses folder names, because titles are inside the pages and reading every chat's pages would be slow.
- Non-English exports, since system lines are matched in English only.
- Parser-failure detection that reports an unsupported export format clearly.

### Game

- Quizzes that mix question types.
- Difficulty settings driven by `SelectionCriteria`.
- End-of-round summary and shareable score.
- Sending multiplayer media directly between browsers with WebRTC, with the encrypted relay as a fallback, so most media never reaches the server.
- Watching a multiplayer game in progress.

### Hosting

- Optionally, define the Google Cloud setup in Terraform, so the environment can be rebuilt from the repository.
- Measuring real process memory under load on a 512 MB instance. The 192 MB cap only counts estimated chat size, so it doesn't bound the whole process. Before encryption, the server reached about 1 GB after parsing 64 chats back to back. The new uploads skip HTML parsing, so they should use far less.
- Scaling past one instance, using sticky sessions or a shared in-memory store. A shared store must not write chats to disk.

### Privacy

Browser encryption is built. See [Going live](#going-live). What's left:

- **Word-based questions,** such as "who used [word] most?", must run in the browser, or use keyed hashes of words, which still reveal how often each word appears.
- **Sentiment analysis** would run in the browser, or need the player's consent to send readable text, for that game only.
- **Hiding message lengths:** pad sealed text to length buckets, so the server can't estimate how long each message is.
- **Large chats:** parse and seal in a web worker, so they don't pause the page.
- **Hosting the front end separately,** for example as a static site built from the public repository, so the API server can't change the code it runs.
- **Confidential computing** with remote attestation, such as AWS Nitro Enclaves or Azure confidential containers, for a guarantee that doesn't depend on trusting the operator.
