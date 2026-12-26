import { useState } from 'react'
import type { ExportFile } from '../chatFiles'
import type { ChatMessage, Reaction } from '../chat/parseChat'
import { isSystemLine } from '../chat/systemMessages'
import type { Slide } from '../roundup/roundup'
import ChatMedia from './ChatMedia'

type Props = {
  slide: Slide
  messages: ChatMessage[]
  files: ReadonlyMap<string, ExportFile>
  // Someone wants a closer look, so the slideshow should wait.
  onExplore: () => void
}

const EARLIER_STEP = 5
const MISSING_NOTE = "This file couldn't be shown."

export default function RoundupSlide({ slide, messages, files, onExplore }: Props) {
  // The context is a best guess, so the viewer can go further back.
  const [start, setStart] = useState(slide.start)
  const highlights = new Set(slide.highlights)

  function showEarlier() {
    onExplore()
    let next = start
    for (let shown = 0; next > 0 && shown < EARLIER_STEP; ) {
      next--
      if (!isSystemLine(messages[next].text)) shown++
    }
    setStart(next)
  }

  const shown = messages
    .slice(start, slide.end + 1)
    .map((message, offset) => ({ message, position: start + offset }))
    .filter(({ message, position }) => highlights.has(position) || !isSystemLine(message.text))

  return (
    <div className="roundup-thread" onPlayCapture={onExplore}>
      {start > 0 && (
        <button type="button" className="roundup-earlier" onClick={showEarlier}>Show earlier messages</button>
      )}
      {shown.map(({ message, position }, index) => (
        <div key={position} className={highlights.has(position) ? 'roundup-message top' : 'roundup-message'}>
          {shown[index - 1]?.message.sender !== message.sender && (
            <p className="roundup-sender">{message.sender}</p>
          )}
          <div className={highlights.has(position) ? 'message' : 'message context'}>
            {message.media.map((path) => (
              <ChatMedia key={path} path={path} file={files.get(path)} missingNote={MISSING_NOTE} />
            ))}
            {message.text && <span className="message-text">{message.text}</span>}
            {!message.text && message.media.length === 0 && (
              <span className="attachment-missing">Sent something that can't be shown</span>
            )}
          </div>
          {message.reactions.length > 0 && <Reactions reactions={message.reactions} />}
        </div>
      ))}
    </div>
  )
}

function Reactions({ reactions }: { reactions: Reaction[] }) {
  const byEmoji = new Map<string, string[]>()
  for (const { emoji, reactor } of reactions) byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), reactor])

  return (
    <ul className="roundup-reactions" aria-label="Reactions">
      {[...byEmoji].map(([emoji, reactors]) => (
        <li key={emoji} title={reactors.join(', ')}>
          {emoji} {reactors.length}
        </li>
      ))}
    </ul>
  )
}
