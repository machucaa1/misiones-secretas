import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QRCodeSVG } from 'qrcode.react';
import { Beaver } from './mascot/Beaver.jsx';
import { ensureAnonymousSession, isSupabaseConfigured, supabase } from './lib/supabase.js';
import './style.css';

const tips = [
  ['¡Psst! Te damos la bienvenida a la agencia.', 'Cada persona recibe misiones secretas. Cumple las tuyas sin levantar sospechas.'],
  ['Invita a tu cuadrilla.', 'Crea una partida y comparte el código o el QR. Necesitáis al menos 3 agentes.'],
  ['Ojito con las pruebas…', 'Más adelante podrás confirmar una misión o acusar a alguien. ¡Que empiece la investigación!'],
];
const savedGameKey = 'misiones-secretas:game';
const friendlyError = (error) => {
  const message = error?.message || 'Ha ocurrido un error inesperado.';
  if (/fetch|network|failed to fetch/i.test(message)) return 'No hay conexión con Supabase. Comprueba internet e inténtalo otra vez.';
  return message.replace(/^error:\s*/i, '');
};

function App() {
  const [help, setHelp] = useState(false), [step, setStep] = useState(0);
  const [screen, setScreen] = useState('home'), [nickname, setNickname] = useState('');
  const [occasion, setOccasion] = useState('cena'), [missionCount, setMissionCount] = useState(3);
  const [code, setCode] = useState(new URLSearchParams(location.search).get('sala')?.toUpperCase() || '');
  const [room, setRoom] = useState(null), [players, setPlayers] = useState([]);
  const [userId, setUserId] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const host = room?.host_user_id === userId;

  async function loadRoom(gameId, keepUrl = true) {
    const [{ data: game, error: gameError }, { data: roster, error: rosterError }] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).single(),
      supabase.from('players').select('user_id,nickname,joined_at').eq('game_id', gameId).order('joined_at'),
    ]);
    if (gameError) throw gameError;
    if (rosterError) throw rosterError;
    setRoom(game); setPlayers(roster || []); setScreen(game.status === 'waiting' ? 'lobby' : game.status);
    if (keepUrl) { localStorage.setItem(savedGameKey, gameId); const u = new URL(location.href); u.searchParams.set('sala', game.code); history.replaceState({}, '', u); }
  }

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    (async () => {
      try {
        const session = await ensureAnonymousSession();
        if (!active) return;
        setUserId(session.user.id);
        const gameId = localStorage.getItem(savedGameKey);
        if (gameId && active) await loadRoom(gameId);
      } catch (e) { if (active && localStorage.getItem(savedGameKey)) setError(friendlyError(e)); }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!room?.id || !supabase) return;
    const channel = supabase.channel(`room:${room.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `game_id=eq.${room.id}` }, () => loadRoom(room.id, false))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${room.id}` }, () => loadRoom(room.id, false))
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [room?.id]);

  async function run(action) {
    setError(''); setBusy(true);
    try { await ensureAnonymousSession(); await action(); }
    catch (e) { setError(friendlyError(e)); }
    finally { setBusy(false); }
  }
  async function createGame(e) {
    e.preventDefault();
    await run(async () => {
      const { data, error: rpcError } = await supabase.rpc('create_game', { p_nickname: nickname, p_occasion: occasion, p_mission_count: Number(missionCount) });
      if (rpcError) throw rpcError;
      setUserId(data.user_id); await loadRoom(data.game_id);
    });
  }
  async function joinGame(e) {
    e.preventDefault();
    await run(async () => {
      const { data, error: rpcError } = await supabase.rpc('join_game', { p_code: code, p_nickname: nickname });
      if (rpcError) throw rpcError;
      setUserId(data.user_id); await loadRoom(data.game_id);
    });
  }
  async function startGame() {
    await run(async () => { const { error: rpcError } = await supabase.rpc('start_game'); if (rpcError) throw rpcError; await loadRoom(room.id, false); });
  }
  async function kick(id) {
    await run(async () => { const { error: rpcError } = await supabase.rpc('kick_player', { p_user_id: id }); if (rpcError) throw rpcError; await loadRoom(room.id, false); });
  }
  const shareUrl = room ? `${location.origin}${location.pathname}?sala=${room.code}` : '';

  return <main className="page">
    <header className="topbar"><div className="brand"><span className="brand-mark">🔎</span><span>AGENCIA<br/><b>CASTOR</b></span></div><button className="help-button" onClick={() => {setStep(0);setHelp(true)}} aria-label="Abrir ayuda">? Ayuda</button></header>
    {screen === 'home' && <>
      <section className="hero"><div className="stamp">CASO<br/>N.º 001</div><div className="hero-copy"><p className="eyebrow">JUEGO DE FIESTA · CONFIDENCIAL</p><h1>Misiones<br/><span>secretas</span></h1><p className="lede">Una misión. Un objetivo. Cero sospechas.</p></div><div className="mascot-stage"><Beaver className="hero-beaver"/><div className="spark spark-one">✦</div><div className="spark spark-two">✦</div></div></section>
      <section className="actions-card"><div className="card-label"><span className="folder-icon">▰</span> ABRIR EXPEDIENTE</div>
        {!isSupabaseConfigured && <div className="setup-note">La agencia está lista. Falta conectar Supabase con el archivo <b>.env.local</b>.</div>}
        <button className="primary-button" onClick={()=>{setScreen('create');setError('')}}>Crear partida <span>→</span></button>
        <div className="divider"><span/>o<span/></div>
        <form onSubmit={joinGame}><label className="field-label" htmlFor="room-code">Código de partida</label><div className="code-row"><input id="room-code" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="P. ej. A1B2C3" maxLength="8" required/><button className="join-button" disabled={busy}>Entrar</button></div><label className="field-label nickname-label" htmlFor="join-nick">Tu apodo</label><input id="join-nick" className="wide-input" value={nickname} onChange={e=>setNickname(e.target.value)} placeholder="Cómo te llamamos" maxLength="24" required/></form>
        <p className="free-note"><span>✓</span> Gratis · Sin registro · Se juega desde el móvil</p>
      </section><footer><span className="mini-seal">SECRETO</span><span>Reúne a tus agentes y que empiece el caso.</span></footer>
    </>}
    {screen === 'create' && <section className="form-card"><button className="back-link" onClick={()=>setScreen('home')}>← Volver</button><h1>Abre un expediente</h1><p>Elige tu nombre en clave y prepara la sala.</p><form onSubmit={createGame}><label className="field-label" htmlFor="create-nick">Tu apodo</label><input id="create-nick" className="wide-input" value={nickname} onChange={e=>setNickname(e.target.value)} placeholder="P. ej. Agente Kiwi" maxLength="24" required/><label className="field-label">¿Qué celebramos?</label><div className="choice-row"><button type="button" className={occasion==='cena'?'choice active':'choice'} onClick={()=>setOccasion('cena')}>🍽️ Cena</button><button type="button" className={occasion==='cumpleanos'?'choice active':'choice'} onClick={()=>setOccasion('cumpleanos')}>🎂 Cumpleaños</button></div><label className="field-label" htmlFor="count">Misiones por agente</label><select id="count" className="wide-input" value={missionCount} onChange={e=>setMissionCount(e.target.value)}>{[1,2,3,4,5,6,7,8,9,10].map(n=><option key={n} value={n}>{n} misiones</option>)}</select><button className="primary-button submit" disabled={busy}>{busy?'Preparando…':'Crear sala secreta →'}</button></form></section>}
    {screen === 'lobby' && room && <section className="form-card lobby"><div className="lobby-head"><span className="mini-seal">SALA SECRETA</span><h1>¡Agentes, al habla!</h1><p>{room.occasion==='cena'?'🍽️ Cena':'🎂 Cumpleaños'} · esperando a la cuadrilla</p></div><div className="room-code"><small>CÓDIGO DE ACCESO</small><strong>{room.code}</strong></div><div className="share-row"><button className="secondary-button" onClick={()=>navigator.clipboard.writeText(shareUrl).then(()=>setError('Enlace copiado. ¡Pásalo a tus agentes!'))}>Copiar enlace ↗</button><button className="secondary-button" onClick={()=>navigator.share?.({title:'Misiones Secretas',url:shareUrl})}>Compartir</button></div><div className="qr-box"><QRCodeSVG value={shareUrl} size={132} level="M" includeMargin/><small>Escanea para entrar en la sala</small></div><div className="roster-title">AGENTES EN LA SALA <b>{players.length}/15</b></div><ul className="roster">{players.map(p=><li key={p.user_id}><span className="agent-icon">🕵️</span><b>{p.nickname}</b>{p.user_id===room.host_user_id&&<span className="host-badge">ANFITRIÓN</span>}{host&&p.user_id!==userId&&<button className="kick" onClick={()=>kick(p.user_id)} aria-label={`Expulsar a ${p.nickname}`}>×</button>}</li>)}</ul>{players.length<3&&<p className="room-hint">Faltan {3-players.length} agente{3-players.length===1?'':'s'} para empezar.</p>}<button className="primary-button submit" onClick={startGame} disabled={!host||players.length<3||busy}>{host?'Empezar partida →':'Esperando al anfitrión…'}</button><p className="room-hint">Vuelve a este enlace si se cierra la página; tu sitio queda guardado en este dispositivo.</p></section>}
    {screen === 'active' && <section className="form-card"><Beaver className="help-beaver"/><h1>¡Caso en marcha!</h1><p>La sala está conectada. Las misiones secretas llegarán en la siguiente fase.</p><div className="room-code"><small>CÓDIGO</small><strong>{room?.code}</strong></div></section>}
    {screen === 'finished' && <section className="form-card"><h1>Partida cerrada</h1><p>El caso ha terminado.</p></section>}
    {error&&<div className="toast" role="status"><span>{error}</span><button onClick={()=>setError('')} aria-label="Cerrar aviso">×</button></div>}
    {help && <div className="modal-backdrop" onClick={()=>setHelp(false)}><section className="help-modal" onClick={e=>e.stopPropagation()}><button className="close" onClick={()=>setHelp(false)} aria-label="Cerrar">×</button><Beaver className="help-beaver"/><div className="speech"><small>CONSEJO DEL INSPECTOR</small><h2>{tips[step][0]}</h2><p>{tips[step][1]}</p></div><div className="help-controls"><span>{step+1} / {tips.length}</span><button className="skip" onClick={()=>setHelp(false)}>Saltar</button><button className="next" onClick={()=>step===tips.length-1?setHelp(false):setStep(step+1)}>{step===tips.length-1?'¡Entendido!':'Siguiente →'}</button></div></section></div>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
