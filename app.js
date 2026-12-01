/*
 * Code Breaker AI — game + application logic
 *
 * ES module. Imports { t, applyStaticI18n } from ./i18n.js and translates the
 * static markup on boot. All user-facing strings go through t(); AI prompt
 * and system strings intentionally remain English.
 *
 * Game: a Mastermind-style deduction duel — the AI hides a four-colour code
 * drawn from six colours (duplicates allowed); you get ten guesses and read
 * black/white feedback pegs after every crack. Every code the model proposes
 * is validated against the six colours before it is accepted.
 *
 * Optional code-setter via any OpenAI-compatible chat-completions endpoint
 * (BYOK — bring your own key); an invalid reply is refused and the model is
 * re-asked, then a built-in local dealer sets the code instead.
 * Storage: localStorage key 'codebreaker-ai' (kept for save compatibility).
 */

import { t, applyStaticI18n } from './i18n.js';
/* Language of the <html> tag (first two letters) → human name used in the AI
   system prompt so the model writes its "thought" note in the UI language. */
const AI_LANG_NAME={en:'English',zh:'Chinese',hi:'Hindi',es:'Spanish',fr:'French',id:'Indonesian',pt:'Portuguese',ru:'Russian',ar:'Arabic',ja:'Japanese',ko:'Korean',vn:'Vietnamese'}[(document.documentElement.lang||'en').slice(0,2).toLowerCase()]||'English';
const AI_LANG_NOTE='\nWrite the "thought" field in '+AI_LANG_NAME+'.';


applyStaticI18n();

(function(){
'use strict';

/* ===== RULES START ===== */
const COLOURS=[
  {key:'E',name:'Ember',hex:'#c04a2e'},
  {key:'A',name:'Amber',hex:'#d9a227'},
  {key:'M',name:'Moss',hex:'#5f8f56'},
  {key:'T',name:'Tide',hex:'#3f7e9c'},
  {key:'V',name:'Violet',hex:'#7f5a9b'},
  {key:'C',name:'Char',hex:'#3d3229'}
];
const KEYS=COLOURS.map(function(c){ return c.key; });
const CODE_LEN=4;
const MAX_GUESSES=10;

/**
 * Look up a colour record by its single-letter key.
 * @param {string} key - colour key (e.g. 'E')
 * @returns {object|null} the COLOURS record, or null when the key is unknown
 */
function colourOf(key){
  for(let i=0;i<COLOURS.length;i++) if(COLOURS[i].key===key) return COLOURS[i];
  return null;
}
/**
 * Localized display name of a colour key.
 * @param {string} key - colour key
 * @returns {string} translated name, or '?' for an unknown key
 */
function colourName(key){ const c=colourOf(key); return c?t('colour.'+key):'?'; }
/**
 * Whether key is one of the six valid colour letters.
 * @param {string} key
 * @returns {boolean}
 */
function isColour(key){ return KEYS.indexOf(String(key))>=0; }

/**
 * Rule check for a code: an array of exactly CODE_LEN valid colour keys.
 * @param {*} code - candidate code (anything else fails)
 * @returns {boolean}
 */
function isValidCode(code){
  if(!Array.isArray(code) || code.length!==CODE_LEN) return false;
  for(let i=0;i<code.length;i++) if(!isColour(code[i])) return false;
  return true;
}

/**
 * Generate a random secret code of CODE_LEN colours (duplicates allowed).
 * @param {function} [rand] - RNG returning [0,1); defaults to Math.random
 * @returns {Array<string>} array of colour keys
 */
function makeCode(rand){
  const r=rand||Math.random;
  const out=[];
  /* %KEYS.length guards against a rand() that returns exactly 1.0 (floor would
     give an out-of-range index). */
  for(let i=0;i<CODE_LEN;i++) out.push(KEYS[Math.floor(r()*KEYS.length)%KEYS.length]);
  return out;
}

/**
 * Score a guess against the secret using classic two-pass Mastermind scoring:
 * black pegs for colour+slot matches first, then white pegs for colour
 * matches among the leftovers.
 * @param {Array<string>} secret - the hidden code
 * @param {Array<string>} guess - the player's guess
 * @returns {object|null} {exact, near} peg counts, or null if either code is invalid
 */
function score(secret,guess){
  if(!isValidCode(secret) || !isValidCode(guess)) return null;
  let exact=0;
  const leftSecret={}, leftGuess={};
  for(let i=0;i<CODE_LEN;i++){
    if(secret[i]===guess[i]){ exact++; continue; }
    leftSecret[secret[i]]=(leftSecret[secret[i]]||0)+1;
    leftGuess[guess[i]]=(leftGuess[guess[i]]||0)+1;
  }
  let near=0;
  for(let k=0;k<KEYS.length;k++){
    const key=KEYS[k];
    if(leftGuess[key] && leftSecret[key]) near+=Math.min(leftGuess[key],leftSecret[key]);
  }
  return {exact:exact,near:near};
}

/**
 * Human-readable list of colour names for a code, e.g. "Ember, Tide, …".
 * @param {Array<string>} code
 * @returns {string}
 */
function codeText(code){
  return (code||[]).map(function(k){ return colourName(k); }).join(', ');
}

/**
 * Localized "n blacks · n whites" summary of a score.
 * @param {number} exact - black peg count
 * @param {number} near - white peg count
 * @returns {string}
 */
function feedbackText(exact,near){
  const b=t(exact===1?'fb.black1':'fb.blackN',{n:exact});
  const w=t(near===1?'fb.white1':'fb.whiteN',{n:near});
  return b+' · '+w;
}
/* ===== RULES END ===== */

/* ------------------------------------------------------------------ *
 * Config (same conventions as the other aikit tools)
 * ------------------------------------------------------------------ */
/** Query a single element (defaults to the whole document). */
const $=(s,r)=>(r||document).querySelector(s);
/** Query all matching elements and return them as an Array. */
const $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
/**
 * HTML-escape a value for safe interpolation into markup.
 * @param {*} s - value to escape (null/undefined become empty string)
 * @returns {string} escaped HTML-safe string
 */
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/**
 * Promise that resolves after ms milliseconds (for UI timing delays).
 * @param {number} ms - delay in milliseconds
 * @returns {Promise<void>}
 */
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

const LS_KEY='codebreaker-ai';
const DEFAULT_CFG={baseUrl:'',apiKey:'',model:'',temperature:0.6};
const S={cfg:Object.assign({},DEFAULT_CFG)};

/**
 * Persist the AI endpoint settings (baseUrl/apiKey/model/temperature) to
 * localStorage under LS_KEY. Silently ignores storage errors.
 * Side effect: writes LS_KEY.
 */
function saveCfg(){ try{ localStorage.setItem(LS_KEY,JSON.stringify({cfg:S.cfg})); }catch(e){} }
/**
 * Load persisted settings into S.cfg, merged over DEFAULT_CFG.
 * Tolerates a missing key, corrupt JSON, or unavailable localStorage —
 * in those cases S.cfg keeps its defaults.
 */
function loadCfg(){
  let d=null;
  try{ d=JSON.parse(localStorage.getItem(LS_KEY)||'null'); }catch(e){ d=null; }
  if(d && d.cfg) S.cfg=Object.assign({},DEFAULT_CFG,d.cfg);
}
/**
 * Whether the configured endpoint can serve model calls: baseUrl and model
 * must be set, and an API key is required unless the endpoint is not
 * api.openai.com (self-hosted gateways may be open).
 * @returns {boolean}
 */
function modelReady(){
  const c=S.cfg;
  if(!String(c.baseUrl||'').trim() || !String(c.model||'').trim()) return false;
  if(c.apiKey && c.apiKey.trim()) return true;
  return !/api\.openai\.com/i.test(c.baseUrl);
}
/**
 * Normalize a user-entered base URL into a full chat-completions endpoint:
 * keeps an explicit …/chat/completions URL, appends /chat/completions to a
 * versioned base (…/v1), and prefixes /v1/ otherwise.
 * @param {string} raw - user-entered base URL or endpoint
 * @returns {string} resolved endpoint URL, or '' when input is empty
 */
function resolveEndpoint(raw){
  let u=String(raw||'').trim().replace(/\s+/g,'');
  if(!u) return '';
  u=u.replace(/\/+$/,'');
  if(/\/chat\/completions$/i.test(u)) return u;
  if(/\/v\d+[a-z0-9]*$/i.test(u)) return u+'/chat/completions';
  return u+'/v1/chat/completions';
}
/**
 * Derive the OpenAI-compatible /models listing URL from the configured base URL.
 * @returns {string}
 */
function modelsEndpoint(){ return resolveEndpoint(S.cfg.baseUrl).replace(/\/chat\/completions$/i,'')+'/models'; }
/**
 * Build request headers for a chat call: JSON content type plus a Bearer
 * Authorization header when cfg.apiKey is set.
 * @param {object} cfg - settings object ({apiKey})
 * @returns {object} headers map
 */
function authHeaders(cfg){
  const h={'Content-Type':'application/json'};
  if(cfg.apiKey && cfg.apiKey.trim()) h.Authorization='Bearer '+cfg.apiKey.trim();
  return h;
}
/* fetch rejects with TypeError on network failure and AbortError on timeout —
   map both to friendly messages before the generic fallback. */
/**
 * Map a thrown fetch error to a friendly localized message: AbortError →
 * timeout, TypeError → unreachable, errors carrying a status keep their
 * message, anything else falls back to err.message or a generic string.
 * @param {*} err - error thrown by fetch() or chat()
 * @returns {string}
 */
function describeFetchError(err){
  if(err && err.name==='AbortError') return t('err.timeout');
  if(err && err.status) return err.message;
  if(err instanceof TypeError) return t('err.unreachable');
  return (err && err.message) || t('err.generic');
}

/**
 * POST one chat-completions request to the configured endpoint.
 * Aborts after 25 s and unwraps array-shaped content parts (some providers
 * return content as [{type:'text',text:…}] rather than a plain string).
 * @param {Array<object>} messages - OpenAI-style [{role, content}] messages
 * @param {object} [opts] - {temperature, maxTokens} overrides
 * @returns {Promise<string>} the assistant's text content, trimmed
 * @throws {Error} localized message on missing endpoint, network failure,
 *   HTTP error (err.status set), non-JSON response, or empty reply
 */
async function chat(messages,opts){
  opts=opts||{};
  const url=resolveEndpoint(S.cfg.baseUrl);
  if(!url) throw new Error(t('err.noEndpoint'));
  const body={
    model:S.cfg.model,
    messages:messages,
    temperature: opts.temperature!=null ? opts.temperature : Number(S.cfg.temperature),
    max_tokens: opts.maxTokens || 200,
    stream:false
  };
  const ctrl=typeof AbortController!=='undefined' ? new AbortController() : null;
  const timer=ctrl ? setTimeout(function(){ ctrl.abort(); },25000) : null;
  let res;
  try{
    res=await fetch(url,{method:'POST',headers:authHeaders(S.cfg),body:JSON.stringify(body),signal:ctrl?ctrl.signal:undefined});
  }catch(err){
    if(timer) clearTimeout(timer);
    throw new Error(describeFetchError(err));
  }
  if(timer) clearTimeout(timer);
  if(!res.ok){
    let detail='';
    try{
      const txt=await res.text();
      try{
        const j=JSON.parse(txt);
        detail=(j && j.error && (j.error.message||j.error)) || j.message || '';
      }catch(e2){ detail=txt; }
    }catch(e3){}
    const err=new Error(t('err.requestFailed',{status:res.status})+(detail?': '+String(detail).slice(0,240):''));
    err.status=res.status;
    throw err;
  }
  let data;
  try{ data=await res.json(); }
  catch(e4){ throw new Error(t('err.notJson')); }
  const msg=data && data.choices && data.choices[0] && data.choices[0].message;
  let content=msg ? msg.content : '';
  if(Array.isArray(content)) content=content.map(c=>(c && (c.text||c.content)) || '').join('');
  content=String(content||'').trim();
  if(!content) throw new Error(t('err.emptyReply'));
  return content;
}

/* ------------------------------------------------------------------ *
 * Game state
 * ------------------------------------------------------------------ */
const G={
  phase:'busy',          /* busy | guess | over */
  secret:[],
  guesses:[],            /* {code, exact, near} */
  current:[null,null,null,null],
  won:null,
  note:'',
  setBy:'local'          /* local | model */
};

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */
/**
 * Render one peg span for a colour key, or an empty placeholder peg.
 * @param {string|null} key - colour key, or null/undefined for an empty peg
 * @param {string} [extra] - extra CSS class(es) appended to the peg
 * @returns {string} HTML markup
 */
function pegHTML(key,size,extra){
  const c=key?colourOf(key):null;
  if(!c) return '<span class="peg empty'+(extra||'')+'"></span>';
  return '<span class="peg'+(extra?' '+extra:'')+'" style="--pg:'+c.hex+'" title="'+colourName(key)+'"></span>';
}

/**
 * Rebuild the colour swatch palette; swatches are disabled while the game
 * is not in 'guess' phase.
 * Side effect: replaces #palette innerHTML.
 */
function renderPalette(){
  const locked=G.phase!=='guess';
  $('#palette').innerHTML=COLOURS.map(function(c,idx){
    return '<button type="button" class="swatch" data-key="'+c.key+'" title="'+colourName(c.key)+' ('+(idx+1)+')" aria-label="'+colourName(c.key)+'"'
      +(locked?' disabled':'')
      +'><b style="--pg:'+c.hex+'"></b><span>'+colourName(c.key)+'</span></button>';
  }).join('');
}

/**
 * Rebuild the four guess-slot buttons from G.current.
 * Side effect: replaces #slots innerHTML.
 */
function renderSlots(){
  const locked=G.phase!=='guess';
  $('#slots').innerHTML=G.current.map(function(k,i){
    return '<button type="button" class="slot'+(k?' filled':'')+'" data-slot="'+i+'" aria-label="'
      +(k?colourName(k)+' — '+t('slot.clear'):t('slot.empty',{n:i+1}))
      +'"'+(locked?' disabled':'')+'>'+(k?pegHTML(k):'')+'</button>';
  }).join('');
}

/**
 * Render the black/white peg strip for a score: black pegs first, then white,
 * padded with empty slots up to CODE_LEN (classic board layout).
 * @param {number} exact - black peg count
 * @param {number} near - white peg count
 * @returns {string} HTML markup
 */
function feedbackHTML(exact,near){
  let out='';
  for(let i=0;i<CODE_LEN;i++){
    if(i<exact) out+='<i class="black"></i>';
    else if(i<exact+near) out+='<i class="white"></i>';
    else out+='<i class="none"></i>';
  }
  return out;
}

/**
 * Rebuild the guess history board and its "n of 10 used" meta line.
 * All MAX_GUESSES rows are rendered up front (unused rows are placeholders)
 * so the board height never jumps.
 * Side effect: replaces #board innerHTML and #boardMeta text.
 */
function renderBoard(){
  const rows=[];
  for(let r=0;r<MAX_GUESSES;r++){
    const g=G.guesses[r];
    const isNow=!g && r===G.guesses.length && G.phase==='guess';
    const won=!!(g && g.exact===CODE_LEN);
    const todo=!g && r>G.guesses.length;
    if(g){
      rows.push('<li class="row'+(won?' win':'')+'">'
        +'<span class="rn">'+(r+1)+'</span>'
        +'<span class="pegs">'+g.code.map(function(k){ return pegHTML(k); }).join('')+'</span>'
        +'<span class="fb">'+feedbackHTML(g.exact,g.near)+'</span>'
        +'</li>');
    }else if(isNow){
      rows.push('<li class="row now">'
        +'<span class="rn">'+(r+1)+'</span>'
        +'<span class="pegs">'+G.current.map(function(k){ return pegHTML(k); }).join('')+'</span>'
        +'<span class="fb">'+feedbackHTML(0,0)+'</span>'
        +'</li>');
    }else{
      rows.push('<li class="row'+(todo?' todo':'')+'">'
        +'<span class="rn">'+(r+1)+'</span>'
        +'<span class="pegs">'+pegHTML(null)+pegHTML(null)+pegHTML(null)+pegHTML(null)+'</span>'
        +'<span class="fb">'+feedbackHTML(0,0)+'</span>'
        +'</li>');
    }
  }
  $('#board').innerHTML=rows.join('');
  $('#boardMeta').textContent=t('board.meta',{used:G.guesses.length,max:MAX_GUESSES});
}

/**
 * Render the hidden secret row: revealed pegs plus the code text once the
 * game is over, otherwise "?" placeholders and the hidden note.
 * Side effect: replaces #secretRow innerHTML and #secretNote text.
 */
function renderSecret(){
  const over=G.phase==='over';
  const pegs=$('#secretRow');
  if(over && isValidCode(G.secret)){
    pegs.innerHTML=G.secret.map(function(k){ return pegHTML(k); }).join('');
    $('#secretNote').textContent=t('secret.revealed',{code:codeText(G.secret)});
  }else{
    pegs.innerHTML=new Array(CODE_LEN).fill('<span class="peg hidden">?</span>').join('');
    $('#secretNote').textContent=t('secret.hidden');
  }
}

/**
 * Update the turn chip/dot, AI thought box, Crack button state and guess hint
 * for the current phase (busy | guess | over).
 * Side effect: mutates several DOM nodes; no re-render of other regions.
 */
function renderStatus(){
  const dot=$('#turnDot'), chip=$('#turnChip'), sub=$('#turnSub');
  const used=G.guesses.length;
  if(G.phase==='busy'){
    chip.textContent=t('status.busy');
    sub.textContent=t('status.oneMoment');
    dot.className='turnDot busy';
  }else if(G.phase==='over'){
    chip.textContent=G.won?t('status.cracked'):t('status.out');
    sub.textContent=t('status.revealed');
    dot.className='turnDot '+(G.won?'done':'bad');
  }else if(G.phase==='guess'){
    chip.textContent=t('status.yourMove');
    sub.textContent=t('status.guess',{n:Math.min(used+1,MAX_GUESSES),max:MAX_GUESSES});
    dot.className='turnDot you';
  }

  const thought=$('#thought');
  if(G.note){ thought.hidden=false; thought.innerHTML='<b>AI</b>'+esc(G.note); }
  else{ thought.hidden=true; thought.textContent=''; }

  const ready=G.phase==='guess' && G.current.every(function(k){ return !!k; });
  $('#crackBtn').disabled=!ready;
  const filled=G.current.filter(Boolean).length;
  $('#guessHint').textContent = G.phase==='busy' ? t('hint.busy')
    : G.phase==='over' ? (G.won?t(used===1?'hint.crackedOne':'hint.crackedMany',{n:used}):t('hint.out'))
    : (ready ? t('hint.ready') : t('hint.picking',{filled:filled}));
}

/** Re-render every board region (palette, slots, board, secret, status) from G. */
function render(){
  renderPalette();
  renderSlots();
  renderBoard();
  renderSecret();
  renderStatus();
}

/* ------------------------------------------------------------------ *
 * Guessing
 * ------------------------------------------------------------------ */
/**
 * Index of the leftmost empty guess slot — picks always fill left to right.
 * @returns {number} slot index 0–3, or -1 when all four slots are filled
 */
function slotIndex(){
  for(let i=0;i<CODE_LEN;i++) if(!G.current[i]) return i;
  return -1;
}

/**
 * Place a colour key into the next empty guess slot.
 * Guards: toasts and returns outside 'guess' phase, for unknown keys, or
 * when the guess row is already full.
 * @param {string} key - colour key
 */
function pickColour(key){
  if(G.phase!=='guess'){ toast(G.phase==='busy'?t('toast.busy'):t('toast.over')); return; }
  if(!isColour(key)) return;
  const i=slotIndex();
  if(i<0){ toast(t('toast.full')); return; }
  G.current[i]=key;
  renderSlots();
  renderStatus();
}

/**
 * Clear one guess slot by index. No-op outside 'guess' phase or on an
 * already-empty slot.
 * @param {number} i - slot index 0–3
 */
function clearSlot(i){
  if(G.phase!=='guess') return;
  if(!G.current[i]) return;
  G.current[i]=null;
  renderSlots();
  renderStatus();
}

/**
 * Clear the whole in-progress guess. No-op outside 'guess' phase; warns via
 * toast when the guess is already empty.
 */
function clearGuess(){
  if(G.phase!=='guess') return;
  if(!G.current.some(Boolean)){ toast(t('toast.nothing')); return; }
  G.current=[null,null,null,null];
  renderSlots();
  renderStatus();
}

/**
 * Commit the current guess: score it against the secret, push a history row,
 * then either end the game (exact match = win, or guesses exhausted) or
 * toast the black/white feedback. No-op unless four colours are chosen.
 * Side effect: mutates G.guesses/G.current and re-renders.
 */
function submitGuess(){
  if(G.phase!=='guess') return;
  if(!G.current.every(Boolean)){ toast(t('toast.needFour')); return; }
  if(G.guesses.length>=MAX_GUESSES){ return; }
  const code=G.current.slice();
  const res=score(G.secret,code);
  G.guesses.push({code:code,exact:res.exact,near:res.near});
  G.current=[null,null,null,null];
  render();
  if(res.exact===CODE_LEN){
    endGame(true);
    return;
  }
  if(G.guesses.length>=MAX_GUESSES){
    endGame(false);
    return;
  }
  toast(t('toast.next',{fb:feedbackText(res.exact,res.near),n:G.guesses.length+1}));
}

/**
 * Finish the game: set phase 'over', reveal the secret, fill the end dialog
 * with the result and move focus to its close button.
 * @param {boolean} won - whether the player cracked the code
 * Side effect: mutates G and shows #endDialog.
 */
function endGame(won){
  G.phase='over';
  G.won=won;
  render();
  const n=G.guesses.length;
  $('#endKicker').textContent=t(won?'end.kickerWin':'end.kickerLose');
  $('#endHeadline').textContent=t(won?'end.headlineWin':'end.headlineLose');
  $('#endBody').textContent=won
    ? t(n===1?'end.bodyWinOne':'end.bodyWinMany',{n:n,code:codeText(G.secret)})
    : t('end.bodyLose',{code:codeText(G.secret)});
  $('#endCode').innerHTML=G.secret.map(function(k){ return pegHTML(k); }).join('');
  $('#endHint').textContent=t(won?'end.hintWin':'end.hintLose');
  $('#endDialog').hidden=false;
  $('#endClose').focus();
}

/* ------------------------------------------------------------------ *
 * Asking the model for a secret code
 * ------------------------------------------------------------------ */
const AI_SYSTEM=[
  'You are the code officer in a game of Code Breaker, a colour-deduction game.',
  'You set one secret code of exactly four colours, drawn from these six, duplicates allowed:',
  COLOURS.map(function(c){ return c.key+' = '+c.name; }).join(', ')+'.',
  'The human gets ten guesses and black/white feedback. You never reveal the code in your reply.',
  'Reply with one JSON object and nothing else: {"code":"EAMT","taunt":"<10 words at most>"}'
].join('\n');

/**
 * Build the user prompt asking the model for a fresh secret code as JSON.
 * @returns {string} prompt text (English by design — see header comment)
 */
function aiPrompt(){
  return [
    'Set a fresh secret code for the human to break.',
    'Use exactly four letters, each one of E A M T V C, duplicates allowed.',
    'Vary your choices: do not always open on the same colours.',
    'Reply with JSON only: {"code":"<four letters>","taunt":"<10 words>"}'
  ].join('\n');
}

/**
 * Extract a candidate code and taunt/thought note from a raw model reply.
 * Tolerates markdown fences, prose around the JSON object, spaced letters
 * and plain "EAMT" answers. Does NOT validate the result — the caller must
 * check isValidCode before accepting it.
 * @param {string} raw - raw model response text
 * @returns {object} {code: Array<string>, note: string} (note capped at 140 chars)
 */
function parseCodeReply(raw){
  const s=String(raw||'').replace(/```(?:json)?/gi,'');
  let obj=null;
  const start=s.indexOf('{');
  if(start>=0){
    let depth=0, end=-1;
    for(let i=start;i<s.length;i++){
      if(s[i]==='{') depth++;
      else if(s[i]==='}'){ depth--; if(!depth){ end=i; break; } }
    }
    if(end>start){ try{ obj=JSON.parse(s.slice(start,end+1)); }catch(e){ obj=null; } }
  }
  let code=obj && (obj.code||obj.secret||obj.colours||obj.colors);
  if(Array.isArray(code)) code=code.map(function(x){ return String(x).trim(); }).join('');
  /* Strip anything that isn't a colour letter, then take the first four —
     tolerant of models that answer "E A M T" or "code: EAMT". */
  if(code) code=String(code).toUpperCase().replace(/[^A-Z]/g,'').slice(0,CODE_LEN);
  if(!code){
    const m=s.toUpperCase().match(/[EAMTVC]{4}/);
    if(m) code=m[0];
  }
  const note=(obj && (obj.taunt||obj.note||obj.thought))||'';
  return {code:String(code||'').split(''),note:String(note).slice(0,140)};
}

/**
 * Ask the model for a secret code, retrying up to 3 times with each refusal
 * fed back into the conversation so the model can correct itself.
 * @returns {Promise<object|null>} {code, note} on success, or null when all
 *   attempts produced invalid codes (caller falls back to the local dealer)
 * @throws {Error} propagated chat() errors (endpoint/network failures)
 * Side effect: appends retry messages to the local msgs array only.
 */
async function requestModelCode(){
  const msgs=[
    {role:'system',content:AI_SYSTEM+AI_LANG_NOTE},
    {role:'user',content:aiPrompt()}
  ];
  /* Up to 3 attempts with the refusal fed back; null means fall back to the
     built-in local dealer. */
  const letters=KEYS.join('');
  for(let attempt=1;attempt<=3;attempt++){
    const raw=await chat(msgs,{temperature:Number(S.cfg.temperature),maxTokens:120});
    const parsed=parseCodeReply(raw);
    if(isValidCode(parsed.code)) return parsed;
    G.note=t('note.attempt',{n:attempt,code:String(parsed.code.join('')||'no code').slice(0,12)});
    renderStatus();
    msgs.push({role:'assistant',content:String(raw).slice(0,300)});
    msgs.push({role:'user',content:'That is not a valid code. It must be exactly four letters from '+letters+' (duplicates allowed) and nothing else. Reply with JSON only, e.g. {"code":"EAMT","taunt":"..."}.'});
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * New game
 * ------------------------------------------------------------------ */
/**
 * Start a new round: reset G, hide the end dialog, then ask the model for
 * the secret when an endpoint is configured — on failure or invalid codes
 * the built-in local dealer sets a random code instead. Finally enters the
 * 'guess' phase and re-renders.
 * Side effect: mutates all of G; sets G.setBy to 'model' or 'local'.
 */
async function newGame(){
  G.phase='busy';
  G.secret=[];
  G.guesses=[];
  G.current=[null,null,null,null];
  G.won=null;
  G.note='';
  G.setBy='local';
  $('#endDialog').hidden=true;
  render();

  let code=null, note='';
  if(modelReady()){
    try{
      const res=await requestModelCode();
      if(res){ code=res.code; note=res.note; G.setBy='model'; }
      else{
        G.note=t('toast.modelNever');
        toast(t('toast.modelFallback'));
      }
    }catch(err){
      G.note=t('note.endpointError',{err:describeFetchError(err)});
      toast(t('toast.endpointFail',{err:describeFetchError(err)}));
    }
  }
  /* Model failure or invalid codes: the local dealer sets the code instead. */
  if(!code) code=makeCode(Math.random);

  G.secret=code;
  G.phase='guess';
  if(G.setBy==='model') G.note=(note?note+' — ':'')+t('note.codeSet',{model:String(S.cfg.model||'the model')});
  render();
  toast(G.setBy==='model' ? t('toast.win') : t('toast.start'));
}

/* ------------------------------------------------------------------ *
 * Toast & settings
 * ------------------------------------------------------------------ */
let toastTimer=null;
/** Hide the toast immediately and cancel its pending auto-hide timer. */
function hideToast(){
  clearTimeout(toastTimer);
  $('#toast').classList.remove('show');
}

/**
 * Show a transient toast message, replacing any currently shown one.
 * @param {string} msg - message text (plain text, not HTML)
 * @param {number} [ms] - auto-hide delay in ms (default 2600)
 * Side effect: writes #toast text and manages toastTimer.
 */
function toast(msg,ms){
  const el=$('#toast');
  el.textContent=msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ el.classList.remove('show'); },ms||2600);
}

/**
 * Refresh the status pill, AI badge line and settings/connect buttons to
 * reflect whether an endpoint is configured (modelReady()).
 * Side effect: updates several DOM nodes.
 */
function syncAiLabels(){
  const ready=modelReady();
  const name=ready ? String(S.cfg.model||'AI') : t('status.local');
  $('#statusText').textContent=name;
  $('#statusPill').classList.toggle('on',ready);
  $('#statusPill').hidden=!ready;
  $('#settingsBtn').hidden=!ready;
  $('#connectBtn').hidden=ready;
  $('#aiBadge').textContent=ready?t('ai.badgeModel'):t('ai.badgeLocal');
  $('#aiLine').textContent=ready
    ? t('ai.lineModel',{name:name})
    : t('ai.lineLocal');
}

/**
 * Populate the settings sheet fields from S.cfg and show it.
 * Side effect: fills form inputs, resets the test result and model chips,
 * shows #settingsSheet.
 */
function openSettings(){
  $('#cfgUrl').value=S.cfg.baseUrl||'';
  $('#cfgKey').value=S.cfg.apiKey||'';
  $('#cfgModel').value=S.cfg.model||'';
  $('#cfgTemp').value=String(S.cfg.temperature);
  $('#cfgTempVal').textContent=Number(S.cfg.temperature).toFixed(2);
  $('#cfgResolved').textContent=resolveEndpoint(S.cfg.baseUrl)||'—';
  $('#testResult').textContent='';
  $('#testResult').className='testResult';
  $('#modelChips').hidden=true;
  $('#modelChips').innerHTML='';
  $('#cfgKey').type='password';
  $('#toggleKey').textContent=t('settings.show');
  $('#settingsSheet').hidden=false;
  $('#cfgUrl').focus();
}
/** Hide the settings sheet. */
function closeSettings(){ $('#settingsSheet').hidden=true; }

/**
 * Read the settings form into S.cfg, persist it to localStorage, refresh the
 * status labels, close the sheet and toast the outcome.
 * Side effect: mutates S.cfg, writes localStorage, closes #settingsSheet.
 */
function saveSettings(){
  S.cfg={
    baseUrl:$('#cfgUrl').value.trim()||DEFAULT_CFG.baseUrl,
    apiKey:$('#cfgKey').value,
    model:$('#cfgModel').value.trim()||DEFAULT_CFG.model,
    temperature:Number($('#cfgTemp').value)
  };
  saveCfg();
  syncAiLabels();
  closeSettings();
  toast(modelReady() ? t('toast.savedAI',{model:S.cfg.model}) : t('toast.savedLocal'));
}

/**
 * Ping the configured endpoint with a trivial "ready" chat request and
 * report the outcome in the sheet's test-result area. Temporarily swaps
 * S.cfg for the form values and always restores it afterwards.
 * Side effect: mutates S.cfg briefly; updates #testResult.
 */
async function testConnection(){
  const btn=$('#testConn'), out=$('#testResult');
  const cfg={baseUrl:$('#cfgUrl').value.trim(),apiKey:$('#cfgKey').value,model:$('#cfgModel').value.trim(),temperature:0.2};
  if(!cfg.baseUrl || !cfg.model){
    out.textContent=t('settings.testNeedBoth');
    out.className='testResult bad';
    return;
  }
  const prev=Object.assign({},S.cfg);
  S.cfg=cfg;
  btn.disabled=true;
  out.textContent=t('settings.testing');
  out.className='testResult';
  try{
    await chat([{role:'user',content:'Reply with the single word: ready'}],{maxTokens:12,temperature:0});
    out.textContent=t('settings.connected');
    out.className='testResult ok';
  }catch(err){
    out.textContent=describeFetchError(err);
    out.className='testResult bad';
  }finally{
    S.cfg=prev;
    btn.disabled=false;
  }
}

/**
 * Fetch the model list from the endpoint's /models API and render up to 60
 * ids as clickable chips that fill the model field when clicked.
 * Side effect: updates #modelChips; toasts on failure.
 */
async function fetchModels(){
  const btn=$('#fetchModels'), box=$('#modelChips');
  btn.disabled=true;
  try{
    const res=await fetch(modelsEndpoint(),{headers:authHeaders(S.cfg)});
    if(!res.ok) throw new Error(t('err.requestFailed',{status:res.status}));
    const data=await res.json();
    const ids=(data && data.data ? data.data : []).map(function(m){ return m && m.id; }).filter(Boolean).slice(0,60);
    if(!ids.length){ toast(t('toast.noModels')); return; }
    box.innerHTML=ids.map(function(id){ return '<button type="button" data-model="'+esc(id)+'">'+esc(id)+'</button>'; }).join('');
    box.hidden=false;
    $$('#modelChips button').forEach(function(b){ b.onclick=function(){ $('#cfgModel').value=b.dataset.model; }; });
  }catch(err){
    toast(describeFetchError(err));
  }finally{
    btn.disabled=false;
  }
}

/* ------------------------------------------------------------------ *
 * Wiring & boot
 * ------------------------------------------------------------------ */
/**
 * Bind all DOM event handlers: settings/new-game buttons, palette and slot
 * click delegation, keyboard shortcuts (1–6 pick, Backspace, Enter, Escape),
 * settings sheet form, and the end dialog.
 */
function wire(){
  $('#settingsBtn').onclick=openSettings;
  $('#connectBtn').onclick=openSettings;
  $('#statusPill').onclick=openSettings;
  $('#aiSettingsBtn').onclick=openSettings;
  $('#newBtn').onclick=newGame;
  $('#clearGuess').onclick=clearGuess;
  $('#crackBtn').onclick=submitGuess;

  $('#palette').addEventListener('click',function(ev){
    const b=ev.target.closest('.swatch');
    if(!b) return;
    pickColour(b.dataset.key);
  });

  $('#slots').addEventListener('click',function(ev){
    const s=ev.target.closest('.slot');
    if(!s) return;
    clearSlot(Number(s.dataset.slot));
  });

  document.addEventListener('keydown',function(ev){
    if(ev.key==='Escape'){
      if(!$('#settingsSheet').hidden){ closeSettings(); return; }
      if(!$('#endDialog').hidden){ $('#endDialog').hidden=true; }
      return;
    }
    const tag=(ev.target && ev.target.tagName)||'';
    if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT') return;
    if(!$('#settingsSheet').hidden || !$('#endDialog').hidden) return;
    if(/^[1-6]$/.test(ev.key)){ pickColour(KEYS[Number(ev.key)-1]); ev.preventDefault(); return; }
    if(ev.key==='Backspace'){ removeLast(); ev.preventDefault(); return; }
    if(ev.key==='Enter'){ submitGuess(); ev.preventDefault(); return; }
  });

  $$('[data-close-settings]').forEach(function(b){ b.onclick=closeSettings; });
  $('#settingsForm').addEventListener('submit',function(ev){ ev.preventDefault(); saveSettings(); });
  $('#toggleKey').onclick=function(){
    const k=$('#cfgKey');
    k.type = k.type==='password' ? 'text' : 'password';
    $('#toggleKey').textContent = k.type==='password' ? t('settings.show') : t('settings.hide');
  };
  $('#cfgTemp').oninput=function(){ $('#cfgTempVal').textContent=Number($('#cfgTemp').value).toFixed(2); };
  $('#cfgUrl').oninput=function(){ $('#cfgResolved').textContent=resolveEndpoint($('#cfgUrl').value)||'—'; };
  $('#testConn').onclick=testConnection;
  $('#fetchModels').onclick=fetchModels;
  $('#endClose').onclick=function(){ $('#endDialog').hidden=true; };
  $('#endNew').onclick=function(){ $('#endDialog').hidden=true; newGame(); };
  $$('[data-close-end]').forEach(function(b){ b.onclick=function(){ $('#endDialog').hidden=true; }; });
}

/**
 * Backspace handler: clear the rightmost filled guess slot (scans right to
 * left). No-op outside 'guess' phase or when the guess is empty.
 */
function removeLast(){
  if(G.phase!=='guess') return;
  for(let i=CODE_LEN-1;i>=0;i--){
    if(G.current[i]){ G.current[i]=null; renderSlots(); renderStatus(); return; }
  }
}

loadCfg();
syncAiLabels();
wire();
newGame();


  /* ---------- Language selector ---------- */
  // Each language is a separate HTML file; picking one navigates to it.
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    const langBtn = langSelect.querySelector('.lang-btn');
    const langMenu = langSelect.querySelector('.lang-menu');
    const langItems = [...langMenu.querySelectorAll('li')];
    const langFull = langBtn.querySelector('.lang-full');
    const langCode = langBtn.querySelector('.lang-code');
    const curFile = location.pathname.split('/').pop() || 'index.html';
    /** Highlight the language item matching the current page file. */
    const markLang = () => {
      langItems.forEach(li => {
        const on = li.dataset.value === curFile;
        li.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) { langFull.textContent = li.dataset.full; langCode.textContent = li.dataset.code; }
      });
    };
    /** Close the language menu and reset aria-expanded. */
    const closeLang = () => { langMenu.hidden = true; langBtn.setAttribute('aria-expanded', 'false'); };
    markLang();
    langBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = langMenu.hidden;
      langMenu.hidden = !open;
      langBtn.setAttribute('aria-expanded', String(open));
    });
    langItems.forEach(li => li.addEventListener('click', () => { location.href = li.dataset.value; }));
    document.addEventListener('click', e => { if (!langSelect.contains(e.target)) closeLang(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLang(); });
  }

  /* ---------- Share ---------- */
  /**
   * Share the page via navigator.share, falling back to copying the URL to
   * the clipboard (with a toast). Silently ignores user-cancelled shares.
   * Side effect: writes to the clipboard when share is unavailable.
   */
  const sharePage = async () => {
    const data = { title: document.title, url: location.href };
    try {
      if (navigator.share) { await navigator.share(data); }
      else {
        await navigator.clipboard.writeText(location.href);
        toast(t('nav.copied'));
      }
    } catch (e) {}
  };
  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', sharePage);
  const footShare = document.getElementById('footShare');
  if (footShare) footShare.addEventListener('click', sharePage);

  /* ---------- Contact dialog ---------- */
  const contactSheet = document.getElementById('contactSheet');
  const contactForm = document.getElementById('contactForm');
  const contactStatus = document.getElementById('contactStatus');
  const cfSend = document.getElementById('cfSend');
  /** Hide the contact dialog. */
  const closeContact = () => { if (contactSheet) contactSheet.hidden = true; };
  document.querySelectorAll('[data-contact-open]').forEach(btn => btn.addEventListener('click', () => {
    if (!contactSheet) return;
    contactStatus.hidden = true; contactStatus.textContent = '';
    contactStatus.className = 'cStatus';
    contactSheet.hidden = false;
    const n = document.getElementById('cfName'); if (n) n.focus();
  }));
  document.querySelectorAll('[data-close-contact]').forEach(el => el.addEventListener('click', closeContact));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && contactSheet && !contactSheet.hidden) closeContact(); });

  if (contactForm) contactForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (cfSend.disabled) return;
    /** Show a validation/success message in the contact sheet status area. */
    const status = (msg, ok) => {
      contactStatus.hidden = false;
      contactStatus.textContent = msg;
      contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
    };
    const name = document.getElementById('cfName').value.trim();
    const email = document.getElementById('cfEmail').value.trim();
    const message = document.getElementById('cfMessage').value.trim();
    if (!name) { status(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status(t('contact.errEmail'), false); return; }
    if (message.length < 10) { status(t('contact.errMessage'), false); return; }
    cfSend.disabled = true;
    const sendLabel = cfSend.querySelector('span');
    const oldLabel = sendLabel ? sendLabel.textContent : '';
    if (sendLabel) sendLabel.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name, email, message,
        website: document.querySelector('#contactForm [name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        contactForm.reset();
        status(t('contact.success'), true);
        setTimeout(closeContact, 2200);
      } else {
        status(t('contact.error'), false);
      }
    } catch (e) {
      status(t('contact.error'), false);
    } finally {
      cfSend.disabled = false;
      if (sendLabel) sendLabel.textContent = oldLabel;
    }
  });

})();
