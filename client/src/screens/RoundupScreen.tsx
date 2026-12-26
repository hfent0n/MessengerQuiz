import { useMemo, useState } from 'react'
import type { ExportFile } from '../chatFiles'
import type { Chat } from '../chat/parseChat'
import { countWords } from '../roundup/replyContext'
import { buildRoundup, dateRange, inRange, withAvailableMedia, yearRange, yearsIn, type RoundupOptions, type Slide } from '../roundup/roundup'
import SlideshowScreen from './SlideshowScreen'

type Props = {
  chat: Chat
  media: ReadonlyMap<string, ExportFile>
  onExit: () => void
}

const SLIDE_COUNTS = [10, 20, 30]
const ORDERS: { value: RoundupOptions['order']; name: string }[] = [
  { value: 'date', name: 'By date' },
  { value: 'countdown', name: 'Countdown to number 1' },
]

// Everything here runs in the browser. Nothing about the chat is sent to the server.
export default function RoundupScreen({ chat, media, onExit }: Props) {
  const messages = useMemo(() => withAvailableMedia(chat.messages, new Set(media.keys())), [chat, media])
  const years = useMemo(() => yearsIn(messages), [messages])

  const [period, setPeriod] = useState<number | 'custom'>(years[0] ?? 'custom')
  const [first, setFirst] = useState(() => (years.length > 0 ? `${years[0]}-01-01` : ''))
  const [last, setLast] = useState(() => (years.length > 0 ? `${years[0]}-12-31` : ''))
  const [slideCount, setSlideCount] = useState(20)
  const [order, setOrder] = useState<RoundupOptions['order']>('date')
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useState<{ slides: Slide[]; heading: string; messageCount: number; reactionCount: number } | null>(null)

  if (show) {
    return (
      <SlideshowScreen
        {...show}
        chatTitle={chat.title}
        messages={messages}
        files={media}
        countdown={order === 'countdown'}
        onClose={() => setShow(null)}
      />
    )
  }

  if (years.length === 0) {
    return (
      <section>
        <h2>{chat.title}</h2>
        <p role="alert">
          This chat's dates couldn't be read, so its messages can't be sorted into a round-up. Exports in English work.
        </p>
        <button type="button" className="link" onClick={onExit}>Choose another chat</button>
      </section>
    )
  }

  function start() {
    const range = period === 'custom' ? dateRange(first, last) : yearRange(period)
    if (!range) {
      setError('Choose a first day that comes before the last day.')
      return
    }

    const slides = buildRoundup(messages, countWords(messages), { ...range, slideCount, order })
    if (slides.length === 0) {
      setError('No messages with reactions were found in those dates.')
      return
    }

    const covered = messages.filter((message) => inRange(message, range))
    setError(null)
    setShow({
      slides,
      heading: period === 'custom' ? `${dayName(range.from)} to ${dayName(range.until - 1)}` : `${period}`,
      messageCount: covered.length,
      reactionCount: covered.reduce((total, message) => total + message.reactions.length, 0),
    })
  }

  return (
    <section>
      <h2>{chat.title}</h2>
      <p className="note">The most-reacted messages, with the conversation around them. It's all made on this device.</p>
      <div className="form">
        <Choices
          legend="When?"
          name="period"
          options={[...years.map((year) => ({ value: year as number | 'custom', name: `${year}` })), { value: 'custom' as const, name: 'Choose dates' }]}
          value={period}
          onChange={setPeriod}
        />
        {period === 'custom' && (
          <div className="date-fields">
            <label className="field">
              <span className="field-label">First day</span>
              <input type="date" className="text-input" value={first} onChange={(event) => setFirst(event.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Last day</span>
              <input type="date" className="text-input" value={last} onChange={(event) => setLast(event.target.value)} />
            </label>
          </div>
        )}
        <Choices
          legend="How many moments?"
          name="slides"
          options={SLIDE_COUNTS.map((count) => ({ value: count, name: `${count}` }))}
          value={slideCount}
          onChange={setSlideCount}
        />
        <Choices legend="In what order?" name="order" options={ORDERS} value={order} onChange={setOrder} />
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions">
          <button type="button" className="button primary" onClick={start}>Make the round-up</button>
        </div>
      </div>
      <button type="button" className="link" onClick={onExit}>Close this chat</button>
    </section>
  )
}

type ChoicesProps<T> = {
  legend: string
  name: string
  options: { value: T; name: string }[]
  value: T
  onChange: (value: T) => void
}

function Choices<T extends string | number>({ legend, name, options, value, onChange }: ChoicesProps<T>) {
  return (
    <fieldset className="field">
      <legend className="field-label">{legend}</legend>
      <div className="choices">
        {options.map((option) => (
          <label key={option.value} className={option.value === value ? 'choice chosen' : 'choice'}>
            <input
              type="radio"
              name={name}
              className="visually-hidden"
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.name}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function dayName(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}
