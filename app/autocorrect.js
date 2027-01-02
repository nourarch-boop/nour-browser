// Auto-correction while typing: fixes common English slips, missing apostrophes, standalone "i",
// and accidental double capitals (like "THis") when finishing a word with Space, punctuation or
// Enter. Pressing Backspace right away restores what was typed and leaves that word alone.
(function () {
'use strict';

// Only clear non-words and unambiguous contractions belong here — never real words that could
// be meant as written (such as "form", "lets", "were", "ill", "well", "id" or "wether").
const TYPOS = Object.freeze({
  i:'I',
  im:"I'm", ive:"I've", idont:"I don't", icant:"I can't", iwont:"I won't",
  dont:"don't", doesnt:"doesn't", didnt:"didn't", cant:"can't", couldnt:"couldn't",
  wouldnt:"wouldn't", shouldnt:"shouldn't", isnt:"isn't", arent:"aren't", wasnt:"wasn't",
  werent:"weren't", hasnt:"hasn't", havent:"haven't", hadnt:"hadn't", mustnt:"mustn't",
  neednt:"needn't", aint:"ain't", oclock:"o'clock",
  youre:"you're", theyre:"they're", weve:"we've", theyve:"they've", youve:"you've",
  youd:"you'd", theyd:"they'd", youll:"you'll", theyll:"they'll", thatll:"that'll",
  thats:"that's", whats:"what's", wheres:"where's", whos:"who's", hows:"how's",
  heres:"here's", theres:"there's", whens:"when's", whys:"why's",
  couldve:"could've", wouldve:"would've", shouldve:"should've", mightve:"might've", mustve:"must've",

  // Everyday transpositions and slips
  teh:'the', hte:'the', thte:'the', adn:'and', nad:'and', anbd:'and',
  taht:'that', thta:'that', htats:"that's",
  tihs:'this', htis:'this', thsi:'this',
  wiht:'with', iwth:'with', wtih:'with', whith:'with',
  waht:'what', hwat:'what', whta:'what',
  wehn:'when', whne:'when', hwen:'when',
  whcih:'which', whihc:'which', wihch:'which', wich:'which',
  wher:'where', wehre:'where', whre:'where',
  thier:'their', theri:'their', tehir:'their',
  theree:'there', threre:'there', htere:'there',
  theese:'these', thsoe:'those', tohse:'those',
  ahve:'have', hvae:'have', haev:'have',
  coudl:'could', shoudl:'should', woudl:'would',
  abotu:'about', baout:'about', aobut:'about',
  agian:'again', agianst:'against', agaisnt:'against',
  alreayd:'already', allready:'already', alraedy:'already',
  alwasy:'always', alwyas:'always', allways:'always',
  alot:'a lot', atleast:'at least', infact:'in fact', aslo:'also', alos:'also',
  anothe:'another', anohter:'another',
  anythign:'anything', anyhting:'anything',
  aroudn:'around', arround:'around', aroudn:'around',
  becuase:'because', beacuse:'because', becasue:'because', becouse:'because', beause:'because',
  beign:'being', benig:'being',
  betwene:'between', beween:'between', bewteen:'between',
  befoer:'before', beofre:'before',
  brwoser:'browser', browesr:'browser', broswer:'browser',
  chnage:'change', chnage:'change', chnages:'changes', chnaged:'changed',
  cleint:'client', cleints:'clients',
  cna:'can', cxan:'can',
  comapny:'company', compnay:'company',
  contian:'contain', contians:'contains',
  currnet:'current', currenlty:'currently',
  deafult:'default', defualt:'default',
  diffrent:'different', diferent:'different', differnet:'different',
  downlaod:'download', donwload:'download', downlaods:'downloads',
  eahc:'each', ehre:'here',
  evrey:'every', eveyr:'every', everythign:'everything', evreything:'everything',
  exmaple:'example', exmaples:'examples',
  firts:'first', fisrt:'first',
  follwo:'follow', follwoing:'following',
  formost:'foremost', fro:'for', // skip? Wait: "to and fro" exists, removed below? Keep out!
  futher:'further', furhter:'further',
  godo:'good', goign:'going', gonig:'going',
  greatful:'grateful', greateful:'grateful',
  happend:'happened', hapened:'happened', happenning:'happening',
  heigth:'height', hieght:'height',
  hlpe:'help', hlep:'help',
  howver:'however', howevre:'however',
  importnat:'important', improtant:'important',
  incldue:'include', inlcude:'include', incldues:'includes',
  infomation:'information', infromation:'information', informatoin:'information',
  intead:'instead', instaed:'instead',
  jsut:'just', jstu:'just',
  knwo:'know', konw:'know', knwos:'knows', kown:'known',
  lenght:'length', widht:'width',
  liek:'like', lkie:'like',
  amke:'make', mkae:'make', amkes:'makes',
  mesage:'message', messgae:'message', mesages:'messages',
  mroe:'more', moer:'more',
  nmae:'name', naem:'name',
  nver:'never', nevre:'never',
  nothign:'nothing', nohting:'nothing',
  numebr:'number', nubmer:'number',
  ofcourse:'of course',
  otehr:'other', ohter:'other', otehrs:'others',
  peopel:'people', poeple:'people',
  plase:'please', plaese:'please', pelase:'please',
  possibel:'possible', posisble:'possible',
  probelm:'problem', porblem:'problem', probelms:'problems',
  provdie:'provide', porvide:'provide',
  quesiton:'question', questoin:'question', quesitons:'questions',
  realy:'really', raelly:'really', relaly:'really',
  repsonse:'response', responce:'response',
  rigth:'rigth', rihgt:'right', // corrected below
  saem:'same', smae:'same',
  serach:'search', esarch:'search', seach:'search',
  shwo:'show', sohw:'show',
  somethign:'something', somehting:'something', soemthing:'something',
  sometime:'sometime', soem:'some', smoe:'some',
  stnad:'stand', strat:'start', satrt:'start',
  sytem:'system', sytsem:'system', sysetm:'system',
  thign:'thing', thigns:'things', htink:'think', thnik:'think', tihnk:'think',
  thansk:'thanks', tahnks:'thanks', thakns:'thanks', thankyou:'thank you',
  throguh:'through', throught:'through',
  todya:'today', toady:'toady', // removed below
  togther:'together', togehter:'together',
  tommorow:'tomorrow', tommorrow:'tomorrow', tomorow:'tomorrow',
  udner:'under', undre:'under',
  untill:'until', unitl:'until',
  usally:'usually', usualy:'usually',
  usefull:'useful', carefull:'careful', helpfull:'helpful', gratefull:'grateful',
  veiw:'view', vewi:'view', veiws:'views',
  wnat:'want', watn:'want', wnats:'wants',
  wrok:'work', owrk:'work', wroking:'working', wroks:'works',
  wrold:'world', wolrd:'world',
  writting:'writing', writen:'written',
  yeasr:'years', yeras:'years', yesterdya:'yesterday',
  yoru:'your', yuor:'your', yuo:'you', oyu:'you',

  // Common English spelling mistakes
  accomodate:'accommodate', accomodation:'accommodation',
  acheive:'achieve', acheived:'achieved', acheivement:'achievement',
  accross:'across',
  adress:'address', adresses:'addresses',
  agressive:'aggressive',
  apparant:'apparent', apparantly:'apparently',
  appearence:'appearance',
  arguement:'argument', arguements:'arguments',
  assassination:'assassination',
  avaliable:'available', availalbe:'available', availble:'available',
  basicly:'basically',
  begining:'beginning', beggining:'beginning',
  beleive:'believe', belive:'believe', beleived:'believed',
  buisness:'business', busines:'business', buesiness:'business',
  calender:'calendar', calenders:'calendars',
  catagory:'category', catagories:'categories',
  cemetary:'cemetery',
  changable:'changeable',
  collegue:'colleague', collegues:'colleagues',
  comming:'coming',
  commited:'committed', comitted:'committed', committment:'commitment',
  comparision:'comparison',
  completly:'completely',
  concious:'conscious', conciousness:'consciousness',
  curiousity:'curiosity',
  decieve:'deceive', decieved:'deceived',
  definately:'definitely', definitly:'definitely', definitley:'definitely', definetly:'definitely',
  desparate:'desperate',
  developement:'development', develope:'develop',
  disapoint:'disappoint', dissapoint:'disappoint', disapointed:'disappointed', dissapointed:'disappointed',
  disappear:'disappear', dissapear:'disappear', disapear:'disappear',
  embarass:'embarrass', embarassed:'embarrassed', embarassing:'embarrassing',
  enviroment:'environment', enviromentally:'environmentally', enviroments:'environments',
  exagerate:'exaggerate', exagerated:'exaggerated',
  excellant:'excellent', exellent:'excellent',
  existance:'existence', existant:'existent',
  experiance:'experience', experianced:'experienced',
  explaination:'explanation',
  familar:'familiar',
  finaly:'finally',
  foriegn:'foreign',
  fourty:'forty',
  forword:'forward', foward:'forward',
  freind:'friend', freinds:'friends', freindly:'friendly',
  goverment:'government', goverments:'governments',
  grammer:'grammar',
  guarentee:'guarantee', garantee:'guarantee', gaurantee:'guarantee', guarenteed:'guaranteed',
  harrass:'harass', harrassed:'harassed',
  humourous:'humorous',
  ignor:'ignore',
  immediatly:'immediately', imediately:'immediately', immediatley:'immediately',
  independant:'independent', independance:'independence',
  interupt:'interrupt', interupted:'interrupted',
  irresistable:'irresistible',
  knowlege:'knowledge', knowledgable:'knowledgeable',
  liason:'liaison',
  libary:'library', libaries:'libraries',
  lightening:'lightning', // wait: "lightening the load" is a real word — excluded below!
  lonly:'lonely',
  maintenence:'maintenance', maintanance:'maintenance',
  millenium:'millennium',
  miniscule:'minuscule',
  mispell:'misspell', mispelled:'misspelled',
  neccessary:'necessary', necesary:'necessary', neccesary:'necessary',
  noticable:'noticeable',
  ocassion:'occasion', occassion:'occasion', ocassional:'occasional', occassional:'occasional',
  occured:'occurred', occuring:'occurring', occurence:'occurrence', occurance:'occurrence',
  oficial:'official', offical:'official',
  oportunity:'opportunity', oppurtunity:'opportunity', oppertunity:'opportunity',
  orignal:'original', origional:'original',
  parliment:'parliament',
  particulary:'particularly',
  pavillion:'pavilion',
  percieve:'perceive', percieved:'perceived',
  performence:'performance',
  permanant:'permanent',
  persistant:'persistent', persistance:'persistence',
  personel:'personnel',
  playwright:'playwright',
  politican:'politician',
  posession:'possession', possesion:'possession',
  potatos:'potatoes', tomatos:'tomatoes',
  prefered:'preferred', prefering:'preferring',
  presense:'presence',
  priviledge:'privilege', privelege:'privilege',
  profesor:'professor', proffesor:'professor',
  promiss:'promise',
  pronounciation:'pronunciation',
  publically:'publicly',
  questionaire:'questionnaire',
  readable:'readable',
  recieve:'receive', recieved:'received', recieving:'receiving', reciever:'receiver',
  recomend:'recommend', reccomend:'recommend', reccommend:'recommend', recomended:'recommended',
  refered:'referred', refering:'referring', refrence:'reference',
  religous:'religious',
  remeber:'remember', rember:'remember', rememeber:'remember',
  repitition:'repetition',
  resistence:'resistance', restaraunt:'restaurant', resturant:'restaurant',
  rythm:'rhythm',
  scedule:'schedule', shedule:'schedule',
  secratary:'secretary', secretery:'secretary',
  seige:'siege',
  sence:'sense',
  seperate:'separate', seperated:'separated', seperately:'separately',
  sieze:'seize', siezed:'seized',
  similiar:'similar', simmilar:'similar',
  sincerly:'sincerely',
  speach:'speech',
  succesful:'successful', successfull:'successful', succesfully:'successfully',
  suprise:'surprise', surprize:'surprise', suprised:'surprised',
  tendancy:'tendency',
  threshhold:'threshold',
  tommorrow:'tomorrow',
  tounge:'tongue',
  truely:'truly',
  unfortunatly:'unfortunately', unfortuantely:'unfortunately',
  unneccessary:'unnecessary', unecessary:'unnecessary',
  vaccuum:'vacuum', vacume:'vacuum',
  vegeterian:'vegetarian',
  vehical:'vehicle',
  visable:'visible',
  wecome:'welcome', wellcome:'welcome',
  wierd:'weird', wierdly:'weirdly'
});

// Remove any accidental real words or placeholder self-maps
const REAL_WORDS = new Set(['fro', 'toady', 'lightening', 'sometime', 'readable', 'playwright', 'disappear']);
const CORRECTIONS = new Map();
for (const [wrong, right] of Object.entries(TYPOS)) {
  if (!REAL_WORDS.has(wrong) && wrong !== right) CORRECTIONS.set(wrong, right);
}
CORRECTIONS.set('rigth', 'right');

// Proper terms that legitimately begin with two capital letters followed by lowercase letters.
const KEEP_DOUBLE_CAPS = new Set(['DSkill', 'DPhil', 'DEng', 'DLitt', 'DMus', 'DSc', 'LLB', 'LLM']);

const ALLOWED_INPUT_TYPES = new Set(['', 'text', 'search']);
const SKIP_AUTOCOMPLETE = new Set([
  'username', 'current-password', 'new-password', 'one-time-code',
  'email', 'url', 'cc-name', 'cc-number', 'cc-csc', 'cc-exp'
]);
const CODE_SELECTOR = '[autocorrect="off"],pre,code,.monaco-editor,.cm-editor,.cm-content,.CodeMirror,.ace_editor,[role="code"]';
const PUNCTUATION_TRIGGERS = new Set([',', '!', '?', ';']);
const WORD_PREFIX_ALLOWED = /^[\s"'“‘(\[{—–]$/;

function applyCase(original, replacement) {
  if (original === 'i') return 'I';
  const lettersOnly = original.replace(/[^A-Za-z]/g, '');
  if (lettersOnly.length > 1 && lettersOnly === lettersOnly.toUpperCase()) {
    return replacement.toUpperCase();
  }
  if (/^[A-Z]/.test(original)) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function correctWord(word) {
  if (!word || !/^[A-Za-z]+$/.test(word)) return null;
  if (word.length === 1) return word === 'i' ? 'I' : null;
  const mapped = CORRECTIONS.get(word.toLowerCase());
  if (mapped) {
    const fixed = applyCase(word, mapped);
    return fixed !== word ? fixed : null;
  }
  // Accidental held-Shift double initial capital: "THis" -> "This", "BRowser" -> "Browser"
  if (/^[A-Z]{2}[a-z]{2,}$/.test(word) && !KEEP_DOUBLE_CAPS.has(word)) {
    return word[0] + word.slice(1).toLowerCase();
  }
  return null;
}

function looksLikeAddress(text) {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed) || trimmed.includes('://')) return true;
  if (!/\s/.test(trimmed) && (/[./:@?=&#\\]/.test(trimmed) || /^localhost$/i.test(trimmed))) return true;
  return false;
}

// Finds the word right before `textBeforeCursor` ends and returns {start, end, original, replacement}
// when it should be auto-corrected, or null when it should be left untouched.
function findCorrection(textBeforeCursor, {addressField = false, allowTrailingDot = false} = {}) {
  if (!textBeforeCursor || (addressField && looksLikeAddress(textBeforeCursor))) return null;
  let end = textBeforeCursor.length;
  if (allowTrailingDot && textBeforeCursor.endsWith('.')) {
    // Only treat a trailing '.' as sentence punctuation if there is whitespace earlier in the text
    // or it is not part of a dotted token such as "foo.teh."
    end -= 1;
  }
  let start = end;
  while (start > 0 && /[A-Za-z']/.test(textBeforeCursor[start - 1])) start--;
  if (start === end) return null;
  // Skip tokens preceded by URL, path, flag, handle, hashtag, CSS or code punctuation
  if (start > 0 && !WORD_PREFIX_ALLOWED.test(textBeforeCursor[start - 1])) return null;
  const original = textBeforeCursor.slice(start, end);
  if (original.includes("'")) return null;
  const replacement = correctWord(original);
  if (!replacement || replacement === original) return null;
  return {start, end, original, replacement};
}

function isAddressOnlyInput(el) {
  const label = (el.getAttribute('aria-label') || '').toLowerCase();
  const placeholder = (el.getAttribute('placeholder') || '').toLowerCase();
  if (el.id === 'uri' || label.includes('magnet') || placeholder.includes('magnet')) return true;
  if (label === 'website address' || placeholder === 'website address') return true;
  return false;
}

function isHybridAddressSearchInput(el) {
  const label = (el.getAttribute('aria-label') || '').toLowerCase();
  const placeholder = (el.getAttribute('placeholder') || '').toLowerCase();
  return label.includes('address bar') || placeholder.includes('enter a website') || placeholder.includes('enter an address');
}

function editableTarget(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path) {
    if (!node || node.nodeType !== 1) continue;
    const tag = node.tagName;
    if (tag === 'TEXTAREA') {
      if (node.disabled || node.readOnly) return null;
      if (node.closest?.(CODE_SELECTOR)) return null;
      return {kind:'input', el:node, addressField:false};
    }
    if (tag === 'INPUT') {
      if (node.disabled || node.readOnly) return null;
      const type = (node.getAttribute('type') || 'text').toLowerCase();
      if (!ALLOWED_INPUT_TYPES.has(type)) return null;
      if (node.closest?.(CODE_SELECTOR)) return null;
      const ac = (node.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
      if (ac.some(token => SKIP_AUTOCOMPLETE.has(token))) return null;
      if (isAddressOnlyInput(node)) return null;
      return {kind:'input', el:node, addressField:isHybridAddressSearchInput(node)};
    }
    if (node.isContentEditable) {
      if (node.closest?.(CODE_SELECTOR)) return null;
      let root = node;
      while (root.parentElement?.isContentEditable) root = root.parentElement;
      if (root.closest?.(CODE_SELECTOR)) return null;
      return {kind:'contenteditable', el:root, addressField:false};
    }
  }
  const doc = event.target?.ownerDocument;
  if (doc?.designMode === 'on' && doc.body) {
    return {kind:'contenteditable', el:doc.body, addressField:false};
  }
  return null;
}

function replaceInInput(doc, el, start, end, text) {
  const valueBefore = el.value;
  el.setSelectionRange(start, end);
  let applied = false;
  try {
    if (typeof doc.execCommand === 'function') {
      applied = doc.execCommand('insertText', false, text) && el.value !== valueBefore;
    }
  } catch {}
  if (!applied) {
    const proto = el.tagName === 'TEXTAREA'
      ? doc.defaultView?.HTMLTextAreaElement?.prototype
      : doc.defaultView?.HTMLInputElement?.prototype;
    const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    const nextValue = valueBefore.slice(0, start) + text + valueBefore.slice(end);
    if (setter) setter.call(el, nextValue);
    else el.value = nextValue;
    const cursor = start + text.length;
    el.setSelectionRange(cursor, cursor);
    const EventCtor = doc.defaultView?.InputEvent || doc.defaultView?.Event || Event;
    el.dispatchEvent(new EventCtor('input', {bubbles:true, composed:true, inputType:'insertText', data:text}));
  }
}

function replaceInContentEditable(doc, startNode, start, end, text) {
  const win = doc.defaultView;
  const selection = win?.getSelection?.();
  if (!selection) return false;
  const range = doc.createRange();
  range.setStart(startNode, start);
  range.setEnd(startNode, end);
  selection.removeAllRanges();
  selection.addRange(range);
  let applied = false;
  try {
    if (typeof doc.execCommand === 'function') {
      applied = doc.execCommand('insertText', false, text);
    }
  } catch {}
  if (!applied) {
    range.deleteContents();
    const textNode = doc.createTextNode(text);
    range.insertNode(textNode);
    const after = doc.createRange();
    after.setStart(textNode, text.length);
    after.collapse(true);
    selection.removeAllRanges();
    selection.addRange(after);
    const EventCtor = win?.InputEvent || win?.Event || Event;
    startNode.parentElement?.dispatchEvent(new EventCtor('input', {bubbles:true, composed:true, inputType:'insertText', data:text}));
  }
  return true;
}

function installAutocorrect(win = typeof window !== 'undefined' ? window : null, {allowSynthetic = false} = {}) {
  if (!win || win.__nourAutocorrectInstalled) return;
  Object.defineProperty(win, '__nourAutocorrectInstalled', {value:true, configurable:true});

  // Remembers the most recent automatic fix so an immediate Backspace undoes it cleanly,
  // and remembers words the user reverted so pressing Space again leaves them as typed.
  let lastFix = null;
  let dismissed = null;

  function isDismissed(targetKey, start, word) {
    return Boolean(dismissed && dismissed.target === targetKey && dismissed.start === start && dismissed.word === word);
  }

  function applyInputTrigger(target, triggerChar, allowTrailingDot) {
    const {el, addressField} = target;
    const doc = el.ownerDocument;
    if (el.selectionStart !== el.selectionEnd || typeof el.selectionStart !== 'number') return false;
    const cursor = el.selectionStart;
    if (addressField && triggerChar === '' && looksLikeAddress(el.value)) return false;
    const found = findCorrection(el.value.slice(0, cursor), {addressField, allowTrailingDot});
    if (!found || isDismissed(el, found.start, found.original)) return false;
    const trailing = el.value.slice(found.end, cursor); // e.g. '.' if allowTrailingDot matched
    const inserted = found.replacement + trailing + triggerChar;
    replaceInInput(doc, el, found.start, cursor, inserted);
    lastFix = {
      kind:'input',
      el,
      start:found.start,
      cursorAfter:found.start + inserted.length,
      revertTo:found.original + trailing
    };
    dismissed = null;
    return true;
  }

  function applyContentEditableTrigger(target, triggerChar, allowTrailingDot) {
    const doc = target.el.ownerDocument;
    const selection = doc.defaultView?.getSelection?.();
    if (!selection || !selection.isCollapsed || !selection.rangeCount) return false;
    const node = selection.anchorNode;
    const cursor = selection.anchorOffset;
    if (!node || node.nodeType !== 3 || !target.el.contains(node)) return false;
    const text = node.nodeValue || '';
    const found = findCorrection(text.slice(0, cursor), {addressField:false, allowTrailingDot});
    if (!found || isDismissed(node, found.start, found.original)) return false;
    const trailing = text.slice(found.end, cursor);
    const inserted = found.replacement + trailing + triggerChar;
    if (!replaceInContentEditable(doc, node, found.start, cursor, inserted)) return false;
    const afterSel = doc.defaultView?.getSelection?.();
    lastFix = afterSel?.isCollapsed && afterSel.anchorNode?.nodeType === 3 ? {
      kind:'contenteditable',
      el:target.el,
      node:afterSel.anchorNode,
      start:afterSel.anchorOffset - inserted.length,
      cursorAfter:afterSel.anchorOffset,
      revertTo:found.original + trailing
    } : null;
    dismissed = null;
    return true;
  }

  win.addEventListener('beforeinput', event => {
    if (!allowSynthetic && !event.isTrusted) return;
    if (event.defaultPrevented || event.isComposing) return;
    if (event.inputType !== 'insertText' || typeof event.data !== 'string' || event.data.length !== 1) {
      if (event.inputType !== 'insertParagraph' && event.inputType !== 'insertLineBreak') lastFix = null;
      return;
    }
    const ch = event.data;
    const isSpace = ch === ' ' || ch === '\u00a0';
    const isPunct = PUNCTUATION_TRIGGERS.has(ch);
    if (!isSpace && !isPunct) {
      lastFix = null;
      return;
    }
    const target = editableTarget(event);
    if (!target) return;
    const triggerChar = isSpace ? ' ' : ch;
    const changed = target.kind === 'input'
      ? applyInputTrigger(target, triggerChar, isSpace)
      : applyContentEditableTrigger(target, triggerChar, isSpace);
    if (changed) event.preventDefault();
    else lastFix = null;
  }, true);

  win.addEventListener('keydown', event => {
    if (!allowSynthetic && !event.isTrusted) return;
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === 'Backspace' && !event.shiftKey && lastFix) {
      const fix = lastFix;
      lastFix = null;
      if (fix.kind === 'input' && event.composedPath().includes(fix.el)
          && fix.el.selectionStart === fix.cursorAfter && fix.el.selectionEnd === fix.cursorAfter
          && fix.start >= 0) {
        event.preventDefault();
        replaceInInput(fix.el.ownerDocument, fix.el, fix.start, fix.cursorAfter, fix.revertTo);
        dismissed = {target:fix.el, start:fix.start, word:fix.revertTo.replace(/\.$/, '')};
        return;
      }
      if (fix.kind === 'contenteditable') {
        const doc = fix.el.ownerDocument;
        const sel = doc.defaultView?.getSelection?.();
        if (sel?.isCollapsed && sel.anchorNode === fix.node && sel.anchorOffset === fix.cursorAfter && fix.start >= 0) {
          event.preventDefault();
          replaceInContentEditable(doc, fix.node, fix.start, fix.cursorAfter, fix.revertTo);
          const after = doc.defaultView?.getSelection?.();
          if (after?.anchorNode) {
            dismissed = {target:after.anchorNode, start:fix.start, word:fix.revertTo.replace(/\.$/, '')};
          }
          return;
        }
      }
    }

    if (event.key === 'Enter') {
      const target = editableTarget(event);
      if (!target) return;
      // Leave autocomplete dropdown picks (such as an ArrowDown-highlighted address suggestion) intact.
      if (target.el.getAttribute?.('aria-activedescendant')) return;
      if (target.kind === 'input') applyInputTrigger(target, '', true);
      else applyContentEditableTrigger(target, '', true);
      lastFix = null;
      return;
    }

    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].includes(event.key)) {
      lastFix = null;
    }
  }, true);

  win.addEventListener('pointerdown', () => { lastFix = null; }, true);
}

if (typeof window !== 'undefined' && window.document) {
  installAutocorrect(window);
}

if (typeof module === 'object' && module.exports) {
  module.exports = {installAutocorrect, correctWord, findCorrection, looksLikeAddress, CORRECTIONS};
}
})();
