import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../chat/parseChat'
import { contextStart, countWords } from './replyContext'
import { buildRoundup, dateRange, withAvailableMedia, yearRange, yearsIn, type RoundupOptions } from './roundup'

// Made-up messages. Real ones must never be used as fixtures.
const START = Date.UTC(2026, 5, 10, 12) / 1000

function said(sender: string, minute: number, text: string, reactions = 0, media: string[] = []): ChatMessage {
  return {
    sender,
    text,
    sentAt: START + minute * 60,
    reactions: Array.from({ length: reactions }, (_, index) => ({ emoji: '😂', reactor: `Person ${index}` })),
    hasMedia: media.length > 0,
    media,
  }
}

const LONG = 'The boat trip was cancelled again and nobody told the captain'

describe('contextStart', () => {
  const start = (messages: ChatMessage[]) => contextStart(messages, messages.length - 1, countWords(messages))

  it('shows a message on its own when nothing was said just before', () => {
    expect(start([said('Ana', 0, 'Night all'), said('Ben', 45, LONG, 5)])).toBe(1)
  })

  it('includes what the message straight away followed', () => {
    expect(start([said('Ana', 0, 'Night all'), said('Ana', 60, 'I burnt the soup'), said('Ben', 61, LONG, 5)])).toBe(1)
  })

  it("includes the sender's own run and what it was answering", () => {
    const messages = [
      said('Cal', 0, 'Morning'),
      said('Ana', 60, 'I burnt the soup'),
      said('Ben', 61, 'Wait'),
      said('Ben', 61.5, 'Hang on'),
      said('Ben', 62, LONG, 5),
    ]
    expect(start(messages)).toBe(1)
  })

  it('reaches past chatter to the question being answered', () => {
    const messages = [
      said('Cal', 0, 'Unrelated morning'),
      said('Ana', 60, 'What time is the train?'),
      said('Cal', 61, 'Hmm'),
      said('Dee', 62, 'Dunno'),
      said('Ben', 63, 'Half past never', 5),
    ]
    expect(start(messages)).toBe(1)
  })

  it('links a question answered several minutes later', () => {
    expect(start([said('Ana', 0, 'Did you feed the cat?'), said('Ben', 8, LONG, 5)])).toBe(0)
  })

  it('includes a remark answered within a few minutes', () => {
    expect(start([said('Ana', 0, 'I like soup'), said('Ben', 4, LONG, 5)])).toBe(0)
  })

  it('leaves out a remark from several minutes earlier', () => {
    expect(start([said('Ana', 0, 'I like soup'), said('Ben', 8, LONG, 5)])).toBe(1)
  })

  it('goes back further when a message is too short to follow alone', () => {
    const before = [said('Ana', 0, 'I like soup'), said('Cal', 1, 'Me too')]
    expect(start([...before, said('Ben', 2, LONG, 5)])).toBe(1)
    expect(start([...before, said('Ben', 2, 'She does', 5)])).toBe(0)
  })

  it('links messages that share an unusual word', () => {
    const messages = [
      said('Ana', 0, 'The marmalade has gone missing'),
      said('Cal', 1, 'Weather is nice'),
      said('Dee', 2, 'Sunny here'),
      said('Cal', 3, 'Lovely'),
      said('Ben', 4, 'I can explain everything about the marmalade incident', 5),
    ]
    expect(start(messages)).toBe(0)
  })

  it('links the latest message from someone who is named', () => {
    const messages = [
      said('Ana Smith', 0, 'Going to bed'),
      said('Cal', 1, 'Weather is nice'),
      said('Dee', 2, 'Sunny here'),
      said('Cal', 3, 'Lovely'),
      said('Ben', 4, 'Nobody goes to sleep at six in the evening, ana', 5),
    ]
    expect(start(messages)).toBe(0)
  })

  it('never looks back more than half an hour', () => {
    expect(start([said('Ana', 0, 'Did you feed the cat?'), said('Ben', 31, 'No', 5)])).toBe(1)
  })

  it('copes with messages that have no time', () => {
    const timeless = { ...said('Ana', 0, 'Hello?'), sentAt: null }
    expect(start([timeless, said('Ben', 1, 'Hi', 5)])).toBe(1)
    expect(start([said('Ana', 0, 'Hello?'), { ...said('Ben', 1, 'Hi', 5), sentAt: null }])).toBe(1)
  })
})

describe('buildRoundup', () => {
  const DAY = 24 * 60
  const build = (messages: ChatMessage[], options: Partial<RoundupOptions> = {}) =>
    buildRoundup(messages, countWords(messages), { ...yearRange(2026), slideCount: 10, order: 'date', ...options })

  it('picks the most reacted messages and plays them in date order', () => {
    const messages = [said('Ana', 0, 'one', 2), said('Ben', DAY, 'two', 1), said('Cal', 2 * DAY, 'three', 5)]
    const slides = build(messages, { slideCount: 2 })

    expect(slides.map((slide) => slide.highlights)).toEqual([[0], [2]])
    expect(slides.map((slide) => slide.rank)).toEqual([2, 1])
  })

  it('counts down to the most reacted', () => {
    const messages = [said('Ana', 0, 'one', 9), said('Ben', DAY, 'two', 1), said('Cal', 2 * DAY, 'three', 5)]
    expect(build(messages, { order: 'countdown' }).map((slide) => slide.highlights[0])).toEqual([1, 2, 0])
  })

  it('puts top messages from one conversation on one slide', () => {
    const messages = [said('Ana', 0, 'I burnt the soup', 4), said('Ben', 1, LONG, 6), said('Cal', DAY, 'later', 1)]
    const slides = build(messages)

    expect(slides).toHaveLength(2)
    expect(slides[0]).toMatchObject({ start: 0, end: 1, highlights: [1, 0] })
  })

  it('adds a popular reply to the slide it follows', () => {
    const slides = build([said('Ana', 0, LONG, 6), said('Ben', 1, 'Incredible', 4)])
    expect(slides).toEqual([{ start: 0, end: 1, highlights: [0, 1], rank: 1 }])
  })

  it('splits conversations that run too long', () => {
    const messages = Array.from({ length: 25 }, (_, index) => said(index % 2 ? 'Ana' : 'Ben', index, `Line ${index}`, 3))
    const slides = build(messages)

    expect(slides.length).toBeGreaterThan(1)
    for (const slide of slides) expect(slide.end - slide.start).toBeLessThan(10)
  })

  it("doesn't let one busy month take over", () => {
    const june = Array.from({ length: 20 }, (_, index) => said('Ana', index * 60, `June ${index}`, 9))
    const later = [1, 2, 3].flatMap((month) =>
      Array.from({ length: 5 }, (_, index) => said('Ben', month * 31 * DAY + index * 60, `Later ${index}`, 2)),
    )
    const slides = build([...june, ...later], { slideCount: 8 })

    expect(slides).toHaveLength(8)
    expect(slides.filter((slide) => slide.highlights[0] < 20)).toHaveLength(4)
  })

  it('fills up from the busy month when there is nothing else', () => {
    const messages = [
      ...Array.from({ length: 10 }, (_, index) => said('Ana', index * 60, `June ${index}`, 9)),
      said('Ben', 40 * DAY, 'July', 1),
    ]
    expect(build(messages, { slideCount: 8 })).toHaveLength(8)
  })

  it('only picks messages in the range, but context can come from before it', () => {
    const midnight = (Date.UTC(2026, 0, 1) / 1000 - START) / 60
    const messages = [said('Ana', midnight - 1, 'Ready to count down?', 9), said('Ben', midnight, 'Happy new year', 3)]
    const slides = build(messages)

    expect(slides).toEqual([{ start: 0, end: 1, highlights: [1], rank: 1 }])
  })

  it('skips event lines, messages without reactions and media that is missing', () => {
    const messages = withAvailableMedia(
      [
        said('Ana', 0, 'Ana named the group Soup Club', 3),
        said('Ben', DAY, 'no reactions'),
        said('Cal', 2 * DAY, '', 3, ['photos/gone.jpg']),
        said('Dee', 3 * DAY, '', 3, ['photos/here.jpg']),
      ],
      new Set(['photos/here.jpg']),
    )
    expect(build(messages).map((slide) => slide.highlights)).toEqual([[3]])
  })

  it('returns nothing for an empty range', () => {
    expect(build([said('Ana', 0, 'one', 2)], yearRange(2020))).toEqual([])
  })
})

describe('ranges', () => {
  it('lists years newest first', () => {
    const messages = [said('Ana', 0, 'a'), said('Ana', 400 * 24 * 60, 'b'), { ...said('Ana', 0, 'c'), sentAt: null }]
    expect(yearsIn(messages)).toEqual([2027, 2026])
  })

  it('includes both days of a custom range', () => {
    expect(dateRange('2026-01-01', '2026-12-31')).toEqual(yearRange(2026))
    expect(dateRange('2026-03-02', '2026-03-01')).toBeNull()
    expect(dateRange('', '2026-03-01')).toBeNull()
  })
})
