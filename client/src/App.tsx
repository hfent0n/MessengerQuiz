import { useCallback, useState } from 'react'
import { loadActiveChat, saveActiveChat, type ActiveChat } from './activeChat'
import { deleteChat } from './api'
import type { ExportFile } from './chatFiles'
import { demoMedia } from './chat/demoChat'
import type { Chat } from './chat/parseChat'
import { keyFromHash, roomKeyText, saveRoomKey } from './chat/keys'
import { releaseMediaUrls } from './mediaUrls'
import { loadRoomToken, saveRoomToken } from './rooms'
import { navigate, useRoute } from './routes'
import GameScreen from './screens/GameScreen'
import HostSetupScreen from './screens/HostSetupScreen'
import JoinScreen from './screens/JoinScreen'
import PrivacyScreen from './screens/PrivacyScreen'
import ModeScreen from './screens/ModeScreen'
import QuizScreen from './screens/QuizScreen'
import RoundupScreen from './screens/RoundupScreen'
import SelectChatScreen from './screens/SelectChatScreen'

export default function App() {
  const route = useRoute()
  const [activeChat, setActiveChat] = useState<ActiveChat | null>(loadActiveChat)
  // Files can't be stored, so a player's media is lost on refresh until the chat is chosen again.
  const [media, setMedia] = useState<ReadonlyMap<string, ExportFile>>(() =>
    activeChat?.demo ? demoMedia() : new Map(),
  )

  // A round-up reads the whole chat, which stays in this tab's memory and is never uploaded. A refresh loses it.
  const [roundup, setRoundup] = useState<{ chat: Chat; media: ReadonlyMap<string, ExportFile> } | null>(null)

  const changeActiveChat = useCallback((chat: ActiveChat | null) => {
    saveActiveChat(chat)
    setActiveChat(chat)
  }, [])

  const clearActiveChat = useCallback(() => changeActiveChat(null), [changeActiveChat])

  function handleUploaded(chat: ActiveChat, chatMedia: ReadonlyMap<string, ExportFile>) {
    releaseMediaUrls()
    setMedia(chatMedia)
    changeActiveChat(chat)
  }

  function closeRoundup() {
    releaseMediaUrls()
    setRoundup(null)
  }

  async function wipeChat() {
    if (activeChat) await deleteChat(activeChat.chatId)
    releaseMediaUrls()
    setMedia(new Map())
    changeActiveChat(null)
    if (route.kind === 'play') {
      saveRoomToken(route.code, null)
      saveRoomKey(route.code, null)
      navigate('/')
    }
  }

  function leaveGame(code: string) {
    saveRoomToken(code, null)
    saveRoomKey(code, null)
    if (activeChat) changeActiveChat({ ...activeChat, mode: undefined })
    navigate('/')
  }

  return (
    <main className="app">
      <h1>Messenger Quiz</h1>
      {route.kind === 'privacy' ? (
        <PrivacyScreen />
      ) : route.kind === 'play' ? (
        <PlayRoute
          key={route.code}
          code={route.code}
          hostMedia={media}
          onWipe={wipeChat}
          onLeave={() => leaveGame(route.code)}
        />
      ) : roundup ? (
        <RoundupScreen chat={roundup.chat} media={roundup.media} onExit={closeRoundup} />
      ) : !activeChat ? (
        <SelectChatScreen onUploaded={handleUploaded} onRoundup={(chat, chatMedia) => setRoundup({ chat, media: chatMedia })} />
      ) : activeChat.mode === 'single' ? (
        <QuizScreen
          key={activeChat.chatId}
          chat={activeChat}
          media={media}
          onWipe={wipeChat}
          onExpired={clearActiveChat}
        />
      ) : activeChat.mode === 'multi' ? (
        <HostSetupScreen chat={activeChat} onBack={() => changeActiveChat({ ...activeChat, mode: undefined })} />
      ) : (
        <ModeScreen
          chat={activeChat}
          onChoose={(mode) => changeActiveChat({ ...activeChat, mode })}
          onSelect={(selection) => changeActiveChat({ ...activeChat, selection })}
          onWipe={wipeChat}
        />
      )}
    </main>
  )
}

// A game link. Players who haven't joined from this tab choose a name first.
type PlayRouteProps = {
  code: string
  // This tab's media, which the host's browser sends to the other players.
  hostMedia: ReadonlyMap<string, ExportFile>
  onWipe: () => void
  onLeave: () => void
}

function PlayRoute({ code, hostMedia, onWipe, onLeave }: PlayRouteProps) {
  const [token, setToken] = useState(() => loadRoomToken(code))
  // The key that opens the chat's messages comes after the # in the link. Browsers never send that part to the
  // server. It's kept for this tab, so a refresh still works.
  const [hasKey] = useState(() => {
    const key = keyFromHash(location.hash)
    if (key) saveRoomKey(code, key)
    return roomKeyText(code) !== null
  })

  if (!hasKey) {
    return (
      <section>
        <h2>This link is incomplete</h2>
        <p role="alert">
          Game links end with a key that unlocks the chat's messages, and this one is missing it. Ask the host to send
          the whole link again.
        </p>
      </section>
    )
  }

  return token ? (
    <GameScreen code={code} token={token} onWipe={onWipe} onLeave={onLeave} hostMedia={hostMedia} />
  ) : (
    <JoinScreen code={code} onJoined={setToken} />
  )
}
