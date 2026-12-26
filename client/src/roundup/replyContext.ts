import type { ChatMessage } from '../chat/parseChat'
import { isSystemLine } from '../chat/systemMessages'

// Works out which earlier messages a message needs to make sense. The export doesn't say what a message replied to,
// so each earlier message is scored on how likely it is to be connected.

const MINUTE = 60

// How far back to look.
const MAX_MESSAGES_BACK = 12
const MAX_SECONDS_BACK = 30 * MINUTE

// Messages closer together than this read as one exchange.
const CLOSE = 2 * MINUTE
// People often take a few minutes to answer.
const PROMPT_REPLY = 5 * MINUTE
const RECENT = 10 * MINUTE

const ENOUGH = 2
const SHORT_TEXT = 30
const MIN_REACTIONS_TO_MATTER = 2

// Words that point back at something already said.
const POINTS_BACK = /^\W*(he|she|they|it|its|it's|that|that's|this|these|those|and|but|because|cos|so|or|same|no|yes|yeah|nah|what|why|who|which)\b/i

export type WordCounts = ReadonlyMap<string, number>

// How often each word is used in the whole chat, so an unusual one can link two messages.
export function countWords(messages: ChatMessage[]): WordCounts {
  const counts = new Map<string, number>()
  for (const message of messages) {
    for (const word of wordsIn(message.text)) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return counts
}

// The position of the earliest message to show with this one. It's the message's own position when it stands alone.
// Everything in between is shown too, so the conversation has no holes.
export function contextStart(messages: ChatMessage[], position: number, words: WordCounts): number {
  const target = messages[position]
  if (target.sentAt === null) return position

  const needsContext = target.media.length === 0 && (target.text.length < SHORT_TEXT || POINTS_BACK.test(target.text))
  const targetWords = unusualWords(target.text, words)
  const checkedSenders = new Set<string>()

  let start = position
  let later = target
  let back = 0
  // Whether every message so far is the target's sender, writing several in a row.
  let inOwnRun = true

  for (let index = position - 1; index >= 0; index--) {
    const earlier = messages[index]
    if (isSystemLine(earlier.text)) continue
    if (earlier.sentAt === null || later.sentAt === null) break

    back++
    const elapsed = target.sentAt - earlier.sentAt
    if (back > MAX_MESSAGES_BACK || elapsed > MAX_SECONDS_BACK) break

    const gap = later.sentAt - earlier.sentAt
    const sameSender = earlier.sender === target.sender
    let score = gap <= CLOSE ? 1 : 0

    if (inOwnRun && sameSender) {
      if (gap <= CLOSE) score += 3
      else inOwnRun = false
    } else if (inOwnRun) {
      // The last thing someone else said before the sender started writing: the likeliest message to be replied to.
      score += gap <= PROMPT_REPLY ? 3 : gap <= RECENT ? 2 : 1
      inOwnRun = false
    }

    if (!sameSender) {
      if (earlier.text.includes('?')) score += 2
      // Only someone's latest message, or naming a talkative person would link to everything they said.
      if (!checkedSenders.has(earlier.sender) && mentions(target.text, earlier.sender)) score += 4
      checkedSenders.add(earlier.sender)
    }
    if (earlier.media.length > 0) score += 2
    if (earlier.reactions.length >= Math.max(MIN_REACTIONS_TO_MATTER, target.reactions.length / 2)) score += 2
    if (targetWords.size > 0 && [...wordsIn(earlier.text)].some((word) => targetWords.has(word))) score += 4
    if (needsContext) score += 2

    // Links weaken with distance, in messages and in time.
    score -= (back - 1) / 2 + elapsed / RECENT

    if (score >= ENOUGH) start = index
    later = earlier
  }

  return start
}

function wordsIn(text: string): Set<string> {
  return new Set(text.replace(/https?:\/\/\S+/g, ' ').toLowerCase().match(/\p{L}{5,}/gu))
}

function unusualWords(text: string, counts: WordCounts): Set<string> {
  const limit = Math.max(3, counts.size / 2000)
  return new Set([...wordsIn(text)].filter((word) => (counts.get(word) ?? 0) <= limit))
}

function mentions(text: string, person: string): boolean {
  const firstName = person.split(/\s+/)[0].toLowerCase()
  return firstName.length >= 3 && new Set(text.toLowerCase().match(/\p{L}+/gu)).has(firstName)
}
