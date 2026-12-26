import type { ChatMessage } from '../chat/parseChat'
import { isSystemLine } from '../chat/systemMessages'
import { contextStart, type WordCounts } from './replyContext'

// One moment from the chat: its top message, and the messages needed to follow it.
export type Slide = {
  // Positions in the chat, inclusive.
  start: number
  end: number
  // The most-reacted message comes first. Others join it when they're part of the same conversation.
  highlights: number[]
  // 1 is the most reacted.
  rank: number
}

export type RoundupOptions = {
  // Seconds since 1970, in the export's local time. From is included and until isn't.
  from: number
  until: number
  slideCount: number
  order: 'date' | 'countdown'
}

// Conversations longer than this are split into separate slides.
const MAX_SLIDE_MESSAGES = 10

// A month gets at most this many times its even share of slides, so one busy week doesn't fill the round-up.
const MONTH_ALLOWANCE = 2

export function buildRoundup(messages: ChatMessage[], words: WordCounts, options: RoundupOptions): Slide[] {
  const candidates = messages.flatMap((message, position) => (canBeTop(message, options) ? [position] : []))
  const months = new Map(candidates.map((position) => [monthOf(messages[position]), 0]))
  const monthLimit = Math.ceil((options.slideCount / Math.max(1, months.size)) * MONTH_ALLOWANCE)

  const slides: Omit<Slide, 'rank'>[] = []
  const overLimit: number[] = []

  function add(position: number, limited: boolean) {
    const start = contextStart(messages, position, words)
    const same = slides.find((slide) => belongsTo(slide, start, position))
    if (same) {
      same.highlights.push(position)
      same.start = Math.min(same.start, start)
      same.end = Math.max(same.end, position)
      return
    }

    const month = monthOf(messages[position])
    if (limited && months.get(month)! >= monthLimit) {
      overLimit.push(position)
      return
    }
    months.set(month, months.get(month)! + 1)
    slides.push({ start, end: position, highlights: [position] })
  }

  // Many messages tie on reactions. Within a tie, months with the fewest slides go first.
  for (const tied of byReactions(messages, candidates)) {
    while (tied.length > 0 && slides.length < options.slideCount) {
      let next = 0
      for (let index = 1; index < tied.length; index++) {
        if (months.get(monthOf(messages[tied[index]]))! < months.get(monthOf(messages[tied[next]]))!) next = index
      }
      add(tied.splice(next, 1)[0], true)
    }
  }

  // Quiet months can leave room, which goes to the best of what the busy ones had left.
  for (const position of overLimit) {
    if (slides.length >= options.slideCount) break
    add(position, false)
  }

  const reactions = (slide: { highlights: number[] }) => messages[slide.highlights[0]].reactions.length
  const ranked = slides
    .sort((a, b) => reactions(b) - reactions(a) || a.end - b.end)
    .map((slide, index) => ({ ...slide, rank: index + 1 }))

  return options.order === 'countdown' ? ranked.reverse() : ranked.sort((a, b) => a.highlights[0] - b.highlights[0])
}

// The years the chat covers, newest first.
export function yearsIn(messages: ChatMessage[]): number[] {
  const years = new Set<number>()
  for (const { sentAt } of messages) if (sentAt !== null) years.add(new Date(sentAt * 1000).getUTCFullYear())
  return [...years].sort((a, b) => b - a)
}

export function yearRange(year: number): { from: number; until: number } {
  return { from: Date.UTC(year, 0, 1) / 1000, until: Date.UTC(year + 1, 0, 1) / 1000 }
}

// From two date inputs, such as "2026-03-01". Both days are included. Null when a date is missing or they're reversed.
export function dateRange(first: string, last: string): { from: number; until: number } | null {
  const from = Date.parse(`${first}T00:00:00Z`) / 1000
  const until = Date.parse(`${last}T00:00:00Z`) / 1000 + 24 * 60 * 60
  return from < until ? { from, until } : null
}

export function inRange(message: ChatMessage, { from, until }: { from: number; until: number }): boolean {
  return message.sentAt !== null && message.sentAt >= from && message.sentAt < until
}

function canBeTop(message: ChatMessage, range: { from: number; until: number }): boolean {
  return (
    message.reactions.length > 0 &&
    inRange(message, range) &&
    (message.media.length > 0 || (message.text !== '' && !isSystemLine(message.text)))
  )
}

function belongsTo(slide: { start: number; end: number }, start: number, position: number): boolean {
  if (position >= slide.start && position <= slide.end) return true
  // Its context reaches into the slide, so it carries on the same conversation.
  return position > slide.end && start <= slide.end && position - Math.min(start, slide.start) < MAX_SLIDE_MESSAGES
}

function byReactions(messages: ChatMessage[], positions: number[]): number[][] {
  const groups = new Map<number, number[]>()
  for (const position of positions) {
    const count = messages[position].reactions.length
    const group = groups.get(count)
    if (group) group.push(position)
    else groups.set(count, [position])
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([, group]) => group)
}

function monthOf({ sentAt }: ChatMessage): number {
  const date = new Date(sentAt! * 1000)
  return date.getUTCFullYear() * 12 + date.getUTCMonth()
}

// Media missing from the export can't be shown, so it's left out here as it is in the quiz.
export function withAvailableMedia(messages: ChatMessage[], available: ReadonlySet<string>): ChatMessage[] {
  return messages.map((message) =>
    message.media.every((path) => available.has(path))
      ? message
      : { ...message, media: message.media.filter((path) => available.has(path)) },
  )
}
