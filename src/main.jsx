import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QRCodeSVG } from 'qrcode.react';
import { Beaver } from './mascot/Beaver.jsx';
import { ensureAnonymousSession, isSupabaseConfigured, supabase } from './lib/supabase.js';
import './style.css';

const savedGameKey = 'misiones-secretas:game';
const guide = {
  home: [['¡Psst, agente!', 'Crea una sala o entra con el código que te han pasado. No hace falta registrarse.'], ['Invita a tu cuadrilla.', 'Compartid enlace o código. Necesitáis tres agentes para empezar.']],
  create: [['Prepara el caso.', 'Elige tu apodo y la ocasión.'], ['Decide la dificultad.', 'Tres misiones por persona es un buen comienzo.']],
  lobby: [['Reúne al equipo.', 'Comparte el código, el enlace o el QR.'], ['¡Ojo al número!', 'Cuando seáis tres, el anfitrión podrá empezar.']],
  active: [['Mira con disimulo.', 'Toca una misión para verla. Se ocultará sola en 12 segundos.'], ['Pide confirmación.', 'Cuando la cumplas, tu objetivo decide si ocurrió. Una acusación se resuelve en privado.']],
  finished: [['Caso cerrado.', 'Revisad la clasificación y las misiones reveladas.'], ['¿Otra ronda?', 'Juega otra vez con la misma cuadrilla.']],
  privacy: [['Tu expediente.', 'Guardamos un apodo y el progreso de la partida.'], ['Limpieza automática.', 'Las salas antiguas se borran pasados 30 días.']],
};
const friendlyError = (error) => {
  const message = error?.message || 'Ha ocurrido un error inesperado.';
  if (/fetch|network|failed to fetch/i.test(message)) return 'Se ha perdido la conexión. Comprueba internet; al volver, recuperarás tu sitio.';
  if (/duplicate|unique/i.test(message)) return 'Ese apodo ya está en la sala. Prueba otro.';
  return message.replace(/^error:\s*/i, '');
};

function App() {
  const [help, setHelp] = useState(false), [helpStep, setHelpStep] = useState(0), [screen, setScreen] = useState('home');
  const [nickname, setNickname] = useState(''), [occasion, setOccasion] = useState('cena'), [missionCount, setMissionCount] = useState(3);
  const [code, setCode] = useState(new URLSearchParams(location.search).get('sala')?.toUpperCase() || '');
  const [room, setRoom] = useState(null), [players, setPlayers] = useState([]), [userId, setUserId] = useState(null);
  const [missions, setMissions] = useState([]), [requests, setRequests] = useState([]), [revealed, setRevealed] = useState({});
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [accused, setAccused] = useState(''), [description, setDescription] = useState(''), [installPrompt, setInstallPrompt] = useState(null);
  const host = room?.host_user_id === userId;
  const shareUrl = room ? `${location.origin}${location.pathname}?sala=${room.code}` : '';
  const helpSteps = guide[screen] || guide.home;
  const helpText = helpSteps[Math.min(helpStep, helpSteps.length - 1)];
  const visibleMissions = useMemo(() => missions.filter((m) => m.status === 'active'), [missions]);

  async function loadRoom(gameId, keepUrl = true) {
    const [{ data: game, error: gameError }, { data: roster, error: rosterError }] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).single(),
      supabase.from('players').select('user_id,nickname,joined_at,points,change_used,last_seen_at').eq('game_id', gameId).order('joined_at'),
    ]);
    if (gameError) throw gameError;
    if (rosterError) throw rosterError;
    setRoom(game); setPlayers(roster || []); setScreen(game.status === 'waiting' ? 'lobby' : game.status);
    if (keepUrl) { localStorage.setItem(savedGameKey, gameId); const u = new URL(location.href); u.searchParams.set('sala', game.code); history.replaceState({}, '', u); }
    return game;
  }
  async function refreshPrivate(gameId, uid = userId, finished = room?.status === 'finished') {
    if (!uid) return;
    let missionQuery = supabase.from('game_missions').select('*').eq('game_id', gameId).order('created_at');
    if (!finished) missionQuery = missionQuery.eq('owner_id', uid);
    const [{ data: own }, { data: req }] = await Promise.all([
      missionQuery,
      supabase.from('mission_requests').select('*').eq('game_id', gameId).or(`requester_id.eq.${uid},responder_id.eq.${uid}`).order('created_at', { ascending: false }),
    ]);
    setMissions(own || []); setRequests(req || []);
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
        if (gameId && active) { const game = await loadRoom(gameId); const { data: member } = await supabase.from('players').select('user_id').eq('game_id', gameId).eq('user_id', session.user.id).maybeSingle(); if (!member) { localStorage.removeItem(savedGameKey); setRoom(null); setScreen('home'); const url = new URL(location.href); url.searchParams.delete('sala'); history.replaceState({}, '', url); } else await refreshPrivate(gameId, session.user.id, game.status === 'finished'); }
      } catch (e) { if (active && localStorage.getItem(savedGameKey)) setError(friendlyError(e)); }
    })();
    const install = (event) => { event.preventDefault(); setInstallPrompt(event); };
    window.addEventListener('beforeinstallprompt', install);
    return () => { active = false; window.removeEventListener('beforeinstallprompt', install); };
  }, []);

  useEffect(() => {
    if (!room?.id || !supabase) return;
    const reload = async () => { try { const game = await loadRoom(room.id, false); await refreshPrivate(room.id, userId, game.status === 'finished'); } catch (e) { setError(friendlyError(e)); } };
    const channel = supabase.channel(`room:${room.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `game_id=eq.${room.id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${room.id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_missions', filter: `game_id=eq.${room.id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mission_requests', filter: `game_id=eq.${room.id}` }, reload)
      .subscribe();
    const heartbeat = setInterval(() => { supabase.rpc('heartbeat').then(({ error: e }) => { if (e) setError(friendlyError(e)); }); }, 25000);
    return () => { clearInterval(heartbeat); supabase.removeChannel(channel); };
  }, [room?.id, userId]);
  useEffect(() => {
    Object.entries(revealed).filter(([, value]) => value).forEach(([id]) => setTimeout(() => setRevealed((old) => ({ ...old, [id]: false })), 12000));
  }, [revealed]);

  async function run(action) {
    setError(''); setNotice(''); setBusy(true);
    try { await ensureAnonymousSession(); return await action(); }
    catch (e) { setError(friendlyError(e)); return { error: e }; }
    finally { setBusy(false); }
  }
  async function createGame(e) {
    e.preventDefault();
    await run(async () => { const { data, error: e } = await supabase.rpc('create_game', { p_nickname: nickname, p_occasion: occasion, p_mission_count: Number(missionCount) }); if (e) throw e; setUserId(data.user_id); await loadRoom(data.game_id); });
  }
  async function joinGame(e) {
    e.preventDefault();
    await run(async () => { const { data, error: e } = await supabase.rpc('join_game', { p_code: code, p_nickname: nickname }); if (e) throw e; setUserId(data.user_id); await loadRoom(data.game_id); await refreshPrivate(data.game_id, data.user_id); });
  }
  async function rpc(name, args = {}, refresh = true) {
    return await run(async () => { const { data, error: e } = await supabase.rpc(name, args); if (e) throw e; if (refresh && room?.id) { const game = await loadRoom(room.id, false); await refreshPrivate(room.id, userId, game.status === 'finished'); } if (data?.message) setNotice(data.message); return data; });
  }
  async function kick(id) { await rpc('kick_player', { p_user_id: id }); }
  async function startGame() { await rpc('start_game'); }
  async function finishGame() { if (window.confirm('¿Cerrar el caso? Las solicitudes pendientes se descartarán.')) await rpc('finish_game'); }
  async function replay() { await run(async () => { const { error: e } = await supabase.rpc('replay_game'); if (e) throw e; await loadRoom(room.id, false); setMissions([]); setRequests([]); }); }
  async function changeMission(id) { const result = await rpc('change_mission', { p_mission_id: id }); if (result?.mission_id) setNotice('Misión cambiada. Tienes una sola oportunidad por partida.'); }
  async function askConfirm(id) { const result = await rpc('request_mission_confirmation', { p_mission_id: id }, false); if (!result?.error) { setNotice('Aviso enviado a tu objetivo; no hemos revelado la misión.'); await refreshPrivate(room.id); } }
  async function accuse(e) { e.preventDefault(); const result = await rpc('accuse_player', { p_accused_id: accused, p_description: description }, false); if (result?.error) return; setDescription(''); setAccused(''); setNotice('Sospecha enviada en privado. Espera la respuesta.'); await refreshPrivate(room.id); }
  async function respond(id, accept) { await rpc('respond_to_mission', { p_request_id: id, p_accept: accept }); }
  async function claimHost() { await rpc('claim_host'); }

  async function shareSummary() {
    const canvas = document.createElement('canvas'); canvas.width = 900; canvas.height = 520;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#f6cc36'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#171717'; ctx.lineWidth = 12; ctx.strokeRect(12, 12, 876, 496);
    ctx.fillStyle = '#171717'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('CASO CERRADO · AGENCIA CASTOR', 52, 86);
    ctx.font = 'bold 31px sans-serif'; ctx.fillText('Clasificación de agentes', 52, 151);
    const sorted = [...players].sort((a,b)=>b.points-a.points).slice(0,8);
    sorted.forEach((p,i)=>{ ctx.font='bold 27px sans-serif'; ctx.fillText(`${i+1}. ${p.nickname}   ·   ${p.points} pt`,60,208+i*38); });
    ctx.font='bold 20px sans-serif'; ctx.fillText('¡Gracias por jugar!',60,478);
    canvas.toBlob(async (blob) => { if (!blob) return; const file = new File([blob], 'caso-cerrado.png', { type:'image/png' }); try { if (navigator.canShare?.({ files:[file] })) await navigator.share({ title:'Caso cerrado', files:[file] }); else { const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download='caso-cerrado.png'; link.click(); URL.revokeObjectURL(link.href); } } catch {} });
  }
  async function installApp() { if (installPrompt) { await installPrompt.prompt(); setInstallPrompt(null); } else setNotice(/iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone: en Safari, pulsa Compartir y después «Añadir a pantalla de inicio».' : 'Android: abre el menú ⋮ del navegador y pulsa «Instalar aplicación» o «Añadir a pantalla de inicio».'); }

  return <main className="page">
    <header className="topbar"><div className="brand"><span className="brand-mark">🔎</span><span>AGENCIA<br/><b>CASTOR</b></span></div><div className="top-actions"><button className="help-button" onClick={()=>{setHelpStep(0);setHelp(true)}} aria-label="Abrir ayuda">? Ayuda</button><button className="help-button privacy-link" onClick={()=>setScreen('privacy')}>Privacidad</button></div></header>
    {screen==='home'&&<>
      <section className="hero"><div className="stamp">CASO<br/>N.º 001</div><div className="hero-copy"><p className="eyebrow">JUEGO DE FIESTA · CONFIDENCIAL</p><h1>Misiones<br/><span>secretas</span></h1><p className="lede">Una misión. Un objetivo. Cero sospechas.</p></div><div className="mascot-stage"><Beaver className="hero-beaver"/><div className="spark spark-one">✦</div><div className="spark spark-two">✦</div></div></section>
      <section className="actions-card"><div className="card-label"><span className="folder-icon">▰</span> ABRIR EXPEDIENTE</div>{!isSupabaseConfigured&&<div className="setup-note">Falta conectar Supabase. Revisa las variables de Pages.</div>}
        <button className="primary-button" onClick={()=>{setScreen('create');setError('')}}>Crear partida <span>→</span></button><div className="divider"><span/>o<span/></div>
        <form onSubmit={joinGame}><label className="field-label" htmlFor="room-code">Código de partida</label><div className="code-row"><input id="room-code" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="P. ej. A1B2C3" maxLength="8" required/><button className="join-button" disabled={busy}>Entrar</button></div><label className="field-label nickname-label" htmlFor="join-nick">Tu apodo</label><input id="join-nick" className="wide-input" value={nickname} onChange={e=>setNickname(e.target.value)} placeholder="Cómo te llamamos" maxLength="24" required/></form>
        <p className="free-note"><span>✓</span> Gratis · Sin registro · Se juega desde el móvil</p>{installPrompt&&<button className="secondary-button install-button" onClick={installApp}>Instalar en este móvil</button>}
      </section><footer><span className="mini-seal">SECRETO</span><span>Reúne a tus agentes y que empiece el caso.</span></footer>
    </>}
    {screen==='create'&&<section className="form-card"><button className="back-link" onClick={()=>setScreen('home')}>← Volver</button><h1>Abre un expediente</h1><p>Elige tu nombre en clave y prepara la sala.</p><form onSubmit={createGame}><label className="field-label" htmlFor="create-nick">Tu apodo</label><input id="create-nick" className="wide-input" value={nickname} onChange={e=>setNickname(e.target.value)} placeholder="P. ej. Agente Kiwi" maxLength="24" required/><label className="field-label">¿Qué celebramos?</label><div className="choice-row"><button type="button" className={occasion==='cena'?'choice active':'choice'} onClick={()=>setOccasion('cena')}>🍽️ Cena</button><button type="button" className={occasion==='cumpleanos'?'choice active':'choice'} onClick={()=>setOccasion('cumpleanos')}>🎂 Cumpleaños</button></div><label className="field-label" htmlFor="count">Misiones por agente</label><select id="count" className="wide-input" value={missionCount} onChange={e=>setMissionCount(e.target.value)}>{[1,2,3,4,5,6,7,8,9,10].map(n=><option key={n}>{n}</option>)}</select><button className="primary-button submit" disabled={busy}>{busy?'Preparando…':'Crear sala secreta →'}</button></form></section>}
    {screen==='lobby'&&room&&<section className="form-card lobby"><div className="lobby-head"><span className="mini-seal">SALA SECRETA</span><h1>¡Agentes, al habla!</h1><p>{room.occasion==='cena'?'🍽️ Cena':'🎂 Cumpleaños'} · esperando a la cuadrilla</p></div><div className="room-code"><small>CÓDIGO DE ACCESO</small><strong>{room.code}</strong></div><div className="share-row"><button className="secondary-button" onClick={()=>navigator.clipboard.writeText(shareUrl).then(()=>setNotice('Enlace copiado. ¡Pásalo a tus agentes!'))}>Copiar enlace ↗</button><button className="secondary-button" onClick={()=>navigator.share?.({title:'Misiones Secretas',url:shareUrl})}>Compartir</button></div><div className="qr-box"><QRCodeSVG value={shareUrl} size={132} level="M" includeMargin/><small>Escanea para entrar en la sala</small></div><div className="roster-title">AGENTES EN LA SALA <b>{players.length}/15</b></div><ul className="roster">{players.map(p=><li key={p.user_id}><span className="agent-icon">🕵️</span><b>{p.nickname}</b>{p.user_id===room.host_user_id&&<span className="host-badge">ANFITRIÓN</span>}{host&&p.user_id!==userId&&<button className="kick" onClick={()=>kick(p.user_id)} aria-label={`Expulsar a ${p.nickname}`}>×</button>}</li>)}</ul>{players.length<3&&<p className="room-hint">Faltan {3-players.length} agente{players.length===2?'':'s'} para empezar.</p>}<button className="primary-button submit" onClick={startGame} disabled={!host||players.length<3||busy}>{host?'Empezar partida →':'Esperando al anfitrión…'}</button>{!host&&players.some(p=>Date.now()-new Date(p.last_seen_at).getTime()>90000)&&<button className="secondary-button submit" onClick={claimHost}>Pedir relevo de anfitrión</button>}<p className="room-hint">Al volver con este enlace, recuperas tu sitio en este dispositivo.</p></section>}
    {screen==='active'&&room&&<section className="form-card active-card"><div className="lobby-head"><span className="mini-seal">CASO ACTIVO</span><h1>Misiones secretas</h1><p>Toca una tarjeta para verla; se ocultará sola en 12 segundos.</p></div>
      <div className="mission-grid">{visibleMissions.map((m,i)=><article className="mission-card" key={m.id}><div className="mission-card-top"><span>EXPEDIENTE {String(i+1).padStart(2,'0')}</span><span className="mini-seal">SECRETO</span></div>{revealed[m.id]?<p className="mission-text">{m.title}</p>:<button className="reveal-button" onClick={()=>setRevealed(x=>({...x,[m.id]:true}))}>🔒 Toca para mirar</button>}<small className="target-label">OBJETIVO: {players.find(p=>p.user_id===m.target_id)?.nickname||'agente'}</small><div className="mission-actions"><button className="secondary-button" disabled={requests.some(r=>r.mission_id===m.id&&r.status==='pending')} onClick={()=>askConfirm(m.id)}>✓ Cumplida</button><button className="secondary-button change-button" disabled={players.find(p=>p.user_id===userId)?.change_used||requests.some(r=>r.mission_id===m.id&&r.status==='pending')} onClick={()=>changeMission(m.id)}>↻ Cambiar</button></div></article>)}</div>
      <form className="accuse-form" onSubmit={accuse}><h2>¿Sospechas de alguien?</h2><p>La persona elegida verá tu descripción en privado.</p><label className="field-label" htmlFor="accused">Agente que acusas</label><select id="accused" className="wide-input" value={accused} onChange={e=>setAccused(e.target.value)} required><option value="">Elige agente…</option>{players.filter(p=>p.user_id!==userId).map(p=><option value={p.user_id} key={p.user_id}>{p.nickname}</option>)}</select><label className="field-label" htmlFor="description">¿Qué crees que intentaba?</label><textarea id="description" className="wide-input" maxLength="240" minLength="4" value={description} onChange={e=>setDescription(e.target.value)} placeholder="Creo que intentaba que…" required/><button className="secondary-button submit" disabled={busy}>Enviar acusación privada</button></form>
      <div className="inbox"><h2>Avisos de agentes</h2>{requests.filter(r=>r.responder_id===userId&&r.status==='pending').map(r=><article className="request-card" key={r.id}><b>{players.find(p=>p.user_id===r.requester_id)?.nickname||'Agente'} te pide confirmar</b><p>{r.kind==='accusation'?<>«{r.description}» ¿Ha acertado?</>:'Dice que ha cumplido una misión que te tenía como objetivo. ¿Ha ocurrido?'}</p><div className="share-row"><button className="primary-button" onClick={()=>respond(r.id,true)}>Sí, es verdad</button><button className="secondary-button" onClick={()=>respond(r.id,false)}>No, no ocurrió</button></div></article>)}{requests.filter(r=>r.requester_id===userId).slice(0,4).map(r=><p className="room-hint" key={r.id}>{r.kind==='accusation'?'Tu acusación':'Tu aviso'}: {r.status==='pending'?'esperando respuesta':r.status==='accepted'?'confirmado':'rechazado'}.</p>)}</div>
      {host&&<button className="finish-button" onClick={finishGame}>Terminar partida</button>}
    </section>}
    {screen==='finished'&&room&&<section className="form-card final-card"><div className="lobby-head"><span className="mini-seal">CASO CERRADO</span><h1>¡Buen trabajo, equipo!</h1><p>Clasificación · {room.code}</p></div><h2>🏆 Clasificación</h2><ol className="ranking">{[...players].sort((a,b)=>b.points-a.points).map((p,i)=><li key={p.user_id}><b>{p.nickname}</b><span>{p.points} pt{p.points===1?'':'s'}</span></li>)}</ol><h2>Misiones reveladas</h2><div className="revealed-list">{missions.map(m=><p key={m.id}><b>{players.find(p=>p.user_id===m.owner_id)?.nickname}</b> → {m.title} <small>{m.status==='completed'?'✓ cumplida':m.status==='cancelled'?'⊘ anulada':'sin confirmar'}</small></p>)}</div><div className="awards"><div>🦫 <b>Agente de película</b><small>{[...players].sort((a,b)=>b.points-a.points)[0]?.nickname||'—'}</small></div><div>🕵️ <b>Maestro del misterio</b><small>{missions.filter(m=>m.status==='cancelled').length} misión(es) anulada(s)</small></div></div><button className="primary-button submit" onClick={replay} disabled={busy}>Jugar otra vez con este grupo ↻</button><button className="secondary-button submit" onClick={shareSummary}>Compartir imagen resumen</button><button className="secondary-button submit" onClick={installApp}>Instalar (opcional)</button></section>}
    {screen==='privacy'&&<section className="form-card"><button className="back-link" onClick={()=>setScreen(room?.status==='waiting'?'lobby':room?.status||'home')}>← Volver</button><Beaver className="help-beaver"/><h1>Privacidad de la agencia</h1><p>La partida usa un apodo, un identificador anónimo del navegador y el progreso del juego. No pedimos nombre real, correo ni contraseña.</p><p>Las misiones se muestran solo a quien las tiene asignadas hasta que termina la partida. El navegador no puede cambiar la puntuación: Supabase la calcula al confirmar una acción.</p><p>Las salas y su contenido se eliminan automáticamente al pasar 30 días. Si borras los datos del navegador, puedes recuperar tu sitio abriendo el mismo enlace en ese navegador mientras conserve su sesión anónima.</p><p className="room-hint">Si abres el enlace dentro de TikTok o Instagram, usa el menú de compartir y elige «Abrir en navegador» (Chrome o Safari).</p><button className="secondary-button submit" onClick={installApp}>Ayuda para instalar</button></section>}
    {error&&<div className="toast" role="alert"><span>{error}</span><button onClick={()=>setError('')} aria-label="Cerrar aviso">×</button></div>}{notice&&<div className="toast" role="status"><span>{notice}</span><button onClick={()=>setNotice('')} aria-label="Cerrar aviso">×</button></div>}
    {help&&<div className="modal-backdrop" onClick={()=>setHelp(false)}><section className="help-modal" onClick={e=>e.stopPropagation()}><button className="close" onClick={()=>setHelp(false)} aria-label="Cerrar">×</button><Beaver className="help-beaver"/><div className="speech"><small>CONSEJO DEL INSPECTOR · {helpStep+1}/{helpSteps.length}</small><h2>{helpText[0]}</h2><p>{helpText[1]}</p></div><div className="help-controls"><button className="skip" onClick={()=>setHelp(false)}>Saltar</button><button className="next" onClick={()=>helpStep+1>=helpSteps.length?setHelp(false):setHelpStep(helpStep+1)}>{helpStep+1>=helpSteps.length?'¡Entendido!':'Siguiente →'}</button></div></section></div>}
  </main>;
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
createRoot(document.getElementById('root')).render(<App/>);
