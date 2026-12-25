<script lang="ts">
  // The screens, in the family's frame (Würfle's App.svelte): the band on top and the footer below,
  // except in a game, where the arena has the screen to itself. "/" is the start; "/KXPT" a room and
  // the link people share: a room this device was in lately is taken again at once, any other asks
  // who you are first (Join). The shared keyboard lives in the page.
  import { onMount } from 'svelte';
  import { online, joinRoom, leaveRoom, stopEntering } from './lib/online.svelte';
  import { forgetRoom, knowsRoom } from './lib/store';
  import { unlockAudio } from './lib/sound';
  import { loadCensus } from './lib/census';
  import Bar from './components/Bar.svelte';
  import Footer from './components/Footer.svelte';
  import Guide from './components/Guide.svelte';
  import Home from './components/Home.svelte';
  import Join from './components/Join.svelte';
  import Lobby from './components/Lobby.svelte';
  import Play from './components/Play.svelte';
  import Results from './components/Results.svelte';
  import Local from './components/Local.svelte';

  const CODE = /^[A-Z]{4}$/;
  let path = $state(location.pathname);
  let local = $state(false);
  let localPlaying = $state(false);
  /** Taking a known room again: nothing shows until its view is here. */
  let reclaiming = $state(false);

  const code = $derived(codeFrom(path));
  const phase = $derived(online.view?.phase ?? null);
  const fullscreen = $derived((!local && phase === 'playing') || (local && localPlaying));

  function codeFrom(p: string) {
    const segment = p.replace(/^\/+|\/+$/g, '').toUpperCase();
    return CODE.test(segment) ? segment : null;
  }

  function go(to: string, replace = false) {
    if (location.pathname !== to) history[replace ? 'replaceState' : 'pushState'](null, '', to);
    path = to;
    scrollTo(0, 0);
  }

  function home() {
    if (online.view) leaveRoom();
    stopEntering();
    local = false;
    go('/');
  }

  /** The server's word that this seat is gone; anything else (a slow network, a 502) is asked again. */
  const GONE = ['no-room', 'full', 'taken', 'kicked'];
  async function reclaim(c: string) {
    reclaiming = true;
    while (code === c && !online.view) {
      const ready = new AbortController();
      const timer = setTimeout(() => ready.abort(), 15_000);
      try {
        await joinRoom(c, ready.signal);
      } catch (e) {
        if (GONE.includes((e as { code?: string }).code ?? '')) {
          // Join.svelte shows what's wrong (a room that's gone says so).
          forgetRoom(c);
          break;
        }
        if (code === c) await new Promise((r) => setTimeout(r, 1500));
      } finally {
        clearTimeout(timer);
      }
    }
    reclaiming = false;
  }

  /** The shared keyboard has no path of its own, but a step in the history: Back leads to the start. */
  function openLocal() {
    history.pushState({ local: true }, '', '/');
    local = true;
  }
  function closeLocal() {
    if (history.state?.local) history.back();
    else local = false;
  }

  // A new screen puts its buttons where the last one's were ("Start the game" under "Back to the room"):
  // the second tap of a double tap isn't meant for it. Keys (a click without a press) go through.
  const screen = $derived(`${code}|${phase}|${local}|${localPlaying}`);
  let changed = -Infinity;
  let shown = '';
  $effect(() => {
    if (shown && shown !== screen) changed = performance.now();
    shown = screen;
  });
  function settle(event: MouseEvent) {
    if (event.detail > 0 && performance.now() - changed < 500) {
      event.stopPropagation();
      event.preventDefault();
    }
  }

  // Out of a room for good (kicked, the room gone, opened in a newer tab): back to the start, which
  // says why.
  $effect(() => {
    if (!online.view && code && ['kicked', 'no-room', 'elsewhere'].includes(online.error)) go('/', true);
  });

  // The room's own link stays in the address bar (online.svelte.ts writes it); the path follows.
  $effect(() => {
    const c = online.view?.code;
    if (c && path !== `/${c}`) path = `/${c}`;
  });

  // The shared keyboard's game has no path of its own: no update notice over it (Dashboard's script
  // reads this; in a room it stays away by the path).
  $effect(() => void document.documentElement.toggleAttribute('data-notice-wait', local));

  onMount(() => {
    if (!code && path !== '/') go('/', true);
    if (code && knowsRoom(code)) void reclaim(code);
    const onPop = () => {
      path = location.pathname;
      local = Boolean(history.state?.local) && path === '/';
      if (online.view && codeFrom(path) !== online.view.code) leaveRoom();
      else if (!online.view) stopEntering();
    };
    if (history.state?.local) history.replaceState(null, '', location.pathname);
    addEventListener('popstate', onPop);
    const onLeft = () => (path = location.pathname);
    addEventListener('room:left', onLeft);
    setTimeout(loadCensus, 600);
    const wake = () => unlockAudio();
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
    return () => {
      removeEventListener('popstate', onPop);
      removeEventListener('room:left', onLeft);
      removeEventListener('pointerdown', wake);
      removeEventListener('keydown', wake);
    };
  });
</script>

{#if !fullscreen}<Bar code={online.view?.code ?? null} onhome={home} />{/if}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<main class:playing={fullscreen} onclickcapture={settle}>
  {#if local}
    <Local onExit={closeLocal} bind:playing={localPlaying} />
  {:else if phase === 'playing'}
    <Play />
  {:else if phase === 'results' || (online.view && online.results)}
    <Results />
  {:else if online.view}
    <Lobby />
  {:else if code}
    {#if !reclaiming}
      <Join {code} onback={() => go('/')} />
    {/if}
  {:else}
    <Home onjoin={(c) => go(`/${c}`)} onlocal={openLocal} />
  {/if}
</main>

{#if !fullscreen}<Footer />{/if}

<!-- How to play, opened from anywhere (src/lib/ui.svelte.ts). -->
<Guide />

{#if online.view || (reclaiming && code)}
  <ewo-connection class="connection" class:in-game={fullscreen} state={reclaiming && !online.view ? 'connecting' : online.conn}></ewo-connection>
{/if}

<style>
  /* The connection pill (Folio's <ewo-connection>): under the band, or at the top of the arena. */
  .connection {
    --ewo-connection-top: calc(env(safe-area-inset-top, 0px) + var(--bar-h) + 8px);
    --ewo-connection-bg: var(--ink);
    --ewo-connection-fg: var(--ground);
    --ewo-connection-font: var(--ewo-sans);
  }
  .connection.in-game {
    --ewo-connection-top: calc(env(safe-area-inset-top, 0px) + 12px);
  }
  main {
    position: relative;
    z-index: 1;
    max-width: var(--page);
    min-height: calc(100dvh - var(--bar-h) - 120px);
    margin: 0 auto;
    padding: 8px var(--gutter) 48px;
  }
  main.playing {
    max-width: none;
    min-height: 0;
    padding: 0;
  }

  /* In the browser (not installed), Safari's toolbar floats over the bottom of the page. */
  @media not (display-mode: standalone) {
    @supports (-webkit-touch-callout: none) {
      main:not(.playing) {
        padding-bottom: 96px;
      }
    }
  }
</style>
