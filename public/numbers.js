import { MAX_AMOUNT } from './domain.js';
import { digits } from './language.js';
const small = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const scale = { thousand: 1000, lakh: 100000, lakhs: 100000, crore: 10000000, crores: 10000000, million: 1000000 };
const hindi = 'शून्य एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे'.split(' ');
const roman = 'shunya ek do teen chaar paanch chhah saat aath nau das gyarah barah terah chaudah pandrah solah satrah atharah unnis bees ikkees baees teis chaubees pachchees chhabbees sattais atthais untees tees iktees battees taintees chauntees paintees chhattees Saintees adtees untalees chalees iktalees bayalees taintalees chawalees paintalees chhiyalees saintalees adtalees unchaas pachaas ikyavan bavan tirpan chauvan pachpan chhappan sattavan atthavan unsath saath iksath basath tirsath chaunsath painsath chhiyasath sadsath adsath unhattar sattar ikhattar bahattar tihattar chauhattar pachhattar chhihattar satahattar athahattar unasi assi ikyasi bayasi tirasi chaurasi pachasi chhiyasi sattasi atthasi navasi nabbe ikyanave banave tiranave chauranave pachanave chhiyanave sattanave atthanave ninyanave'.toLowerCase().split(' ');
export const hindiNumberRoman = Object.fromEntries(hindi.map((word,index)=>[word,roman[index]]));
const numberAliases=Object.fromEntries([...hindi.map((w,i)=>[w,String(i)]),...roman.map((w,i)=>[w,String(i)]),...Object.entries({चार:'4',पाँच:'5',छः:'6',छे:'6',पन्द्रह:'15',अठ्ठाईस:'28',इक्यानवे:'91',ninety:'ninety',char:'4',panch:'5',che:'6',chhe:'6',sau:'hundred',सौ:'hundred',hazar:'thousand',hazaar:'thousand',हजार:'thousand',हज़ार:'thousand',लाख:'lakh',करोड़:'crore',करोड:'crore',डेढ़:'dedh',देढ़:'dedh',ढाई:'dhai',सवा:'sawa',साढ़े:'saadhe',साढे:'saadhe',पौने:'paune',sadhe:'saadhe',saade:'saadhe',sade:'saadhe',paunay:'paune',और:'and',दशमलव:'point',dashamlav:'point'})]);
const numberWords=[...Object.keys(small),...Object.keys(tens),'hundred',...Object.keys(scale),'point','and','dedh','dhai','sawa','saadhe','paune',...Object.keys(numberAliases)];
export const numberToken='(?:[0-9०-९][0-9०-९,]*(?:\\.[0-9०-९]+)?|'+numberWords.sort((a,b)=>b.length-a.length).join('|')+')';
const amountRun=`${numberToken}(?:[ -]+${numberToken})*`;
const currencyPattern=`(?<![\\p{L}\\p{N}])(?:(?:₹\\s*|\\brs\\.?\\s*|\\binr\\s*|\\b(?:rupees?|rupaye)\\s+|रुपये\\s+)(${amountRun})|(${amountRun})\\s+(?:rupees?\\b|rupaye\\b|rupaya\\b|rupay\\b|rupe\\b|rupaiye\\b|रुपये|रुपए|रुपया))`;
export const withoutCurrencyAmounts=text=>text.replace(new RegExp(currencyPattern,'giu'),' ').replace(/\s+/gu,' ').trim();
const normalizeAmount = text => digits(text).normalize('NFC').toLowerCase().split(/\s+/).map(w=>numberAliases[w] ?? w).join(' ');

function underHundred(words) {
  if (words.length === 1 && small[words[0]] !== undefined) return small[words[0]];
  if (words.length === 1 && tens[words[0]]) return tens[words[0]];
  if (words.length === 2 && tens[words[0]] && small[words[1]] > 0 && small[words[1]] < 10) return tens[words[0]] + small[words[1]];
  if (words.length === 1 && /^\d+$/.test(words[0])) return Number(words[0]);
  throw new Error('Please say the amount again, or type it as digits.');
}
function chunk(words) {
  const i = words.indexOf('hundred');
  if (i < 0) return underHundred(words);
  if (i > 1 || words.lastIndexOf('hundred') !== i) throw new Error('Please type the amount as digits.');
  const head = i===0?1:underHundred(words.slice(0, i));
  if (head <= 0 || head > 99) throw new Error('Please type the amount as digits.');
  return head * 100 + (words.length > i + 1 ? underHundred(words.slice(i + 1)) : 0);
}
export function integerWords(text) {
  const words = text.toLowerCase().replace(/-/g, ' ').split(/\s+/).filter(w => w && w !== 'and');
  if(words.length===1 && scale[words[0]])return scale[words[0]];
  if (!words.length) throw new Error('Please provide an amount.');
  let sum = 0, pending = [], lastScale = Infinity;
  for (const w of words) {
    if (scale[w]) {
      if (scale[w] >= lastScale || !pending.length) throw new Error('Please type the amount as digits.');
      sum += chunk(pending) * scale[w]; pending = []; lastScale = scale[w];
    } else pending.push(w);
  }
  return sum + (pending.length ? chunk(pending) : 0);
}
export function parseMoney(raw) {
  if (typeof raw !== 'string' || /^\s*-/.test(raw)) throw new Error('Enter a positive rupee amount.');
  const text = normalizeAmount(raw.replace(/₹|\brs\.?\s*|\binr\s*|\brupees?\b|\b(?:rupaye|rupaya|rupay|rupe|rupaiye)\b|रुपये|रुपए|रुपया/gi, '').trim());
  if (text.startsWith('-')) throw new Error('Enter a positive rupee amount.');
  let paise;
  const quarter=text.match(/^(dedh|dhai|sawa|saadhe|paune)(?: (\d+))?(?: (hundred|thousand|lakh|crore))?$/);
  if (quarter) {
    const [,kind,base,unit]=quarter;
    if(!base && !unit && !['dedh','dhai'].includes(kind))throw new Error('Please clarify the amount.');
    if ((kind==='dedh'||kind==='dhai') && base) throw new Error('Please clarify the amount.');
    const quarters=kind==='dedh'?6:kind==='dhai'?10:Number(base || 1)*4+({sawa:1,saadhe:2,paune:-1}[kind]);
    paise=quarters*({hundred:100,thousand:1000,lakh:100000,crore:10000000}[unit] || 1)*25;
  } else if (/^[\d,.]+$/.test(text)) {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(text)) throw new Error('Use a valid rupee amount with at most two decimal places.');
    const [whole, fraction = ''] = text.replaceAll(',', '').split('.');
    paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  } else {
    const parts = text.split(/\s+point\s+/);
    if (parts.length > 2) throw new Error('Please type the amount as digits.');
    let fraction = 0;
    if (parts[1]) {
      const digits = parts[1].trim().split(/\s+/).map(w => /^\d$/.test(w) ? Number(w) : small[w]);
      if (digits.length > 2 || digits.some(n => n === undefined || n > 9)) throw new Error('Say at most two digits after point.');
      fraction = Number(digits.join('').padEnd(2, '0'));
    }
    paise = integerWords(parts[0]) * 100 + fraction;
  }
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise > MAX_AMOUNT) throw new Error('Use an amount from ₹0.01 to ₹1,00,00,000.');
  return paise;
}
export function amountIn(text) {
  // shortcut: bounded amount phrases, not general multilingual conversation.
  text=digits(text).normalize('NFC').replace(/\b20\d\d-\d\d-\d\d\b/g,' ');
  if(/(?:^|[\s,])(?:or|ya|या)(?=$|[\s,])/iu.test(text))throw new Error('Please enter one unambiguous total.');
  const currency=[...text.matchAll(new RegExp(currencyPattern,'giu'))];
  const contextual=[...text.matchAll(new RegExp(`(?:\\b(?:paid|spent|covered|costs?|worth|bill(?: was| is)?|total(?: is| of)?|amount(?: to| is)?|it was|transaction(?: done by [\\p{L} ]+)? was|split(?: it| the amount)?|to)\\s+|राशि\\s+)(${amountRun})(?![\\p{L}\\p{N}])`,'giu'))];
  const amounts=[...currency,...contextual.filter(match=>!currency.some(other=>match.index<other.index+other[0].length && other.index<match.index+match[0].length))];
  if(amounts.length>1)throw new Error('I heard more than one amount. Please enter just the total.');
  const raw=amounts[0]?.[1] || amounts[0]?.[2];
  if(!raw)return null;
  if(/(?:minus|negative|माइनस|ऋणात्मक|[-−]\s*\d)|paise|पैसे/iu.test(text))throw new Error('Please enter a positive total in rupees, with at most two decimal places.');
  return parseMoney(raw);
}

export function numericAmounts(text) {
  text=digits(text).normalize('NFC');
  const run=`${numberToken}(?:[ -]+${numberToken})*`;
  const asDigits=value=>{try{const paise=parseMoney(value);return String(Math.floor(paise/100))+(paise%100?'.'+String(paise%100).padStart(2,'0'):'');}catch{return value;}};
  if(new RegExp(`^${run}$`,'iu').test(text.trim()))return asDigits(text.trim());
  text=text.replace(new RegExp(`(^|[^\\p{L}\\p{N}])(${run})(\\s+(?:rupees?\\b|rupaye\\b|rupaya\\b|rupay\\b|rupe\\b|rupaiye\\b|रुपये|रुपए|रुपया))`,'giu'),(_match,before,amount,currency)=>before+asDigits(amount)+currency);
  return text.replace(new RegExp(`(₹\\s*|\\b(?:rs\\.?|inr|rupees?|rupaye|paid|spent|amount to|amount is|amount)\\s+|(?:राशि|रुपये)\\s+)(${run})`,'giu'),(_match,prefix,amount)=>prefix+asDigits(amount));
}
