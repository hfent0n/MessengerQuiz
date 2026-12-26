import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExportFile } from '../chatFiles'
import type { ChatMessage } from '../chat/parseChat'
import RoundupSlide from '../components/RoundupSlide'
import { mediaUrl } from '../mediaUrls'
import type { Slide } from '../roundup/roundup'

type Props = {
  slides: Slide[]
  heading: string
  chatTitle: string
  messageCount: number
  reactionCount: number
  messages: ChatMessage[]
  files: ReadonlyMap<string, ExportFile>
  countdown: boolean
  onClose: () => void
}

const TITLE_MS = 4_000
const BASE_MS = 4_000
const PER_MESSAGE_MS = 1_000
const PER_CHARACTER_MS = 45
const PER_MEDIA_MS = 2_500
const LONGEST_MS = 25_000

export default function SlideshowScreen({
  slides, heading, chatTitle, messageCount, reactionCount, messages, files, countdown, onClose,
}: Props) {
  // 0 is the title. Slide n is slides[n - 1].
  const [step, setStep] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [fullScreen, setFullScreen] = useState(false)
  const stage = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)

  const slide = step === 0 ? null : slides[step - 1]
  const atEnd = step === slides.length

  const go = useCallback(
    (change: number) => setStep((current) => Math.min(slides.length, Math.max(0, current + change))),
    [slides.length],
  )
  const pause = useCallback(() => setPlaying(false), [])

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      // Arrow keys on a video move through the video.
      if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLMediaElement) return
      if (event.key === 'ArrowRight') go(1)
      else if (event.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [go])

  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => (atEnd ? setPlaying(false) : go(1)), slide ? readingTime(slide, messages) : TITLE_MS)
    return () => clearTimeout(timer)
  }, [playing, atEnd, slide, messages, go])

  // Each slide starts at its top, even after scrolling down a long one. In full screen, the content scrolls instead.
  useEffect(() => {
    content.current?.scrollTo(0, 0)
    if (stage.current && stage.current.getBoundingClientRect().top < 0) stage.current.scrollIntoView()
  }, [step])

  // Loads the next slide's media early, so it's there when the slide appears.
  useEffect(() => {
    const next = slides[step]
    if (!next) return
    for (const message of messages.slice(next.start, next.end + 1)) {
      for (const path of message.media) {
        const file = files.get(path)
        if (file) void mediaUrl(file)
      }
    }
  }, [step, slides, messages, files])

  useEffect(() => {
    const update = () => setFullScreen(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  function toggleFullScreen() {
    // Refused in some embedded browsers, where the slideshow carries on as it was.
    const change = fullScreen ? document.exitFullscreen() : stage.current?.requestFullscreen()
    change?.catch(() => {})
  }

  function togglePlaying() {
    if (atEnd) setStep(0)
    setPlaying(!playing)
  }

  return (
    <section className="slideshow" ref={stage} aria-label="Round-up slideshow">
      <div className="slideshow-progress" aria-hidden="true">
        <div className="slideshow-progress-fill" style={{ width: `${(step / slides.length) * 100}%` }} />
      </div>

      <div className="slideshow-stage" ref={content}>
        {slide ? (
          <>
            <header className="slideshow-header" aria-live={playing ? 'off' : 'polite'}>
              <h2>{countdown ? `Number ${slide.rank}` : dayOf(slide, messages)}</h2>
              <p className="note">
                {countdown ? dayOf(slide, messages) : `${step} of ${slides.length}`}
              </p>
            </header>
            <RoundupSlide key={step} slide={slide} messages={messages} files={files} onExplore={pause} />
          </>
        ) : (
          <div className="slideshow-title">
            <p className="slideshow-heading">{heading}</p>
            <h2>{chatTitle}</h2>
            <p className="note">
              {counted(messageCount, 'message')}, {counted(reactionCount, 'reaction')}, and{' '}
              {slides.length === 1 ? 'the best moment' : `the best ${slides.length} moments`}.
            </p>
          </div>
        )}
      </div>

      <div className="slideshow-controls">
        <button type="button" className="button" disabled={step === 0} onClick={() => go(-1)}>Back</button>
        <button type="button" className="button" onClick={togglePlaying}>
          {playing ? 'Pause' : atEnd ? 'Play again' : 'Play'}
        </button>
        <button type="button" className="button primary" disabled={atEnd} onClick={() => go(1)}>Next</button>
        {document.fullscreenEnabled && (
          <button type="button" className="button" onClick={toggleFullScreen}>
            {fullScreen ? 'Exit full screen' : 'Full screen'}
          </button>
        )}
      </div>
      {!fullScreen && <button type="button" className="link" onClick={onClose}>Change the round-up</button>}
    </section>
  )
}

function readingTime(slide: Slide, messages: ChatMessage[]): number {
  let time = BASE_MS
  for (const { text, media } of messages.slice(slide.start, slide.end + 1)) {
    time += PER_MESSAGE_MS + text.length * PER_CHARACTER_MS + media.length * PER_MEDIA_MS
  }
  return Math.min(time, LONGEST_MS)
}

// The export's times have no time zone and are read as UTC, so they're shown as UTC to match the original.
function dayOf(slide: Slide, messages: ChatMessage[]): string {
  return new Date(messages[slide.highlights[0]].sentAt! * 1000).toLocaleDateString(undefined, {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  })
}

function counted(count: number, one: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : `${one}s`}`
}
