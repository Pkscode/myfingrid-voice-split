import {digits, inHindi} from './language.js';
import {hindiNumberRoman, numericAmounts} from './numbers.js';
const words={...hindiNumberRoman,
  ग्रुप:'group',समूह:'group',बनाओ:'banao',बनाएं:'banaiye',नाम:'naam',का:'ka',जोड़ो:'jodo',जोड़ें:'jodiye',खोलो:'kholo',दिखाओ:'dikhao',में:'mein',सदस्य:'members',गोवा:'Goa',
  कैब:'cab',स्प्लिट:'split',एक़ुअल:'equal',इक्वल:'equal',होगा:'hoga',रहेगा:'rahega',करके:'karke',हमारा:'hamara',आते:'aate',हैं:'hain',रुपे:'rupe',
  मैं:'main',मैंने:'maine',मैने:'maine',मेरे:'mere',मुझे:'mujhe',मेरा:'mera',हम:'hum',हमने:'humne',ने:'ne',
  रुपये:'rupaye',रुपए:'rupaye',रुपया:'rupaya',पैसे:'paise',
  चाय:'chai',खाना:'khaana',खाने:'khaane',लिए:'liye',के:'ke',दिए:'diye',दिये:'diye',दिया:'diya',बीच:'beech',
  बिल:'bill',रात:'raat',पर:'par',पे:'pe',किए:'kiye',किया:'kiya',बाँट:'baant',बांट:'baant',समान:'samaan',
  बराबर:'barabar',बांटो:'baanto',बाँटो:'baanto',और:'aur',सभी:'sabhi',सब:'sab',लोग:'log',
  राहुल:'Rahul',शर्मा:'Sharma',सिंह:'Singh',प्रिया:'Priya',आशा:'Asha',कबीर:'Kabir',मीरा:'Meera',देव:'Dev',अतिथि:'Guest member',
  डेढ़:'dedh',देढ़:'dedh',ढाई:'dhai',सवा:'sawa',साढ़े:'saadhe',साढे:'saadhe',पौने:'paune',सौ:'sau',हजार:'hazaar',हज़ार:'hazaar',लाख:'lakh',करोड़:'crore',
  यही:'yehi',शब्द:'shabd',इस्तेमाल:'istemal',करो:'karo',सेव:'save',खर्च:'kharcha',रद्द:'radd',हाँ:'haan',हां:'haan',कितना:'kitna',देना:'dena',लेना:'lena',हिसाब:'hisaab',बकाया:'bakaya',
};
const consonants=Object.fromEntries('क:k ख:kh ग:g घ:gh ङ:ng च:ch छ:chh ज:j झ:jh ञ:ny ट:t ठ:th ड:d ढ:dh ण:n त:t थ:th द:d ध:dh न:n प:p फ:ph ब:b भ:bh म:m य:y र:r ल:l व:v श:sh ष:sh स:s ह:h ळ:l क़:q ख़:kh ग़:g ज़:z ड़:r ढ़:rh फ़:f'.split(' ').map(pair=>pair.split(':')));
const vowels=Object.fromEntries('अ:a आ:aa इ:i ई:i उ:u ऊ:oo ऋ:ri ए:e ऐ:ai ओ:o औ:au'.split(' ').map(pair=>pair.split(':')));
const marks={'ा':'aa','ि':'i','ी':'i','ु':'u','ू':'oo','ृ':'ri','े':'e','ै':'ai','ो':'o','ौ':'au','ं':'n','ँ':'n','ः':'h','्':'','़':''};
function romanWord(word){
  if(words[word])return words[word];
  const chars=[...word];let result='';
  for(let i=0;i<chars.length;i++){
    const char=chars[i],next=chars[i+1];
    if(consonants[char])result+=consonants[char]+(next==='्'||/[ािीुूृेैोौ]/u.test(next || '')||i===chars.length-1?'':'a');
    else result+=vowels[char] ?? marks[char] ?? '';
  }
  return result;
}
// shortcut: readable deterministic romanization, not translation or a spelling model.
// Unknown Hindi words stay editable; names are still resolved only by explicit aliases.
// Devanagari to Latin letters only. Name matching uses this directly, so a surname such as “Das” never becomes 10.
export const romanize=text=>digits(text).normalize('NFC').replace(/[\u0900-\u0963\u0971-\u097f]+/gu,romanWord).replace(/[।॥]/gu,'.');
export function toHinglish(text){
  return numericAmounts(romanize(text));
}

// The other way, so Hindi is shown in Devanagari: Latin letters to Devanagari. Common Hinglish and English loanwords come
// from this list; any other word (mostly names) is spelled letter by letter, so it can be approximate. Display only:
// the app still reads the Latin words, and nothing here changes what is parsed or saved.
// shortcut: a word list plus phonetic rules, not a transliteration model; widen the list when a common word reads badly.
const hindiWords=Object.fromEntries(`main:मैं mai:मैं maine:मैंने mene:मैंने mera:मेरा mere:मेरे meri:मेरी mujhe:मुझे hum:हम ham:हम humne:हमने hamne:हमने
abhi:अभी ab:अब aaj:आज kal:कल ek:एक do:दो teen:तीन char:चार chaar:चार trip:ट्रिप tour:टूर per:पर par:पर pe:पे ja:जा jaa:जा
raha:रहा rahe:रहे rahi:रही hun:हूँ hu:हूँ hoon:हूँ hain:हैं hai:है tha:था the:थे thi:थी ke:के ki:की ka:का ko:को se:से
sath:साथ saath:साथ sang:संग uske:उसके usake:उसके uska:उसका iske:इसके isake:इसके unke:उनके liye:लिए lie:लिए naya:नया nayaa:नया nayi:नई
group:ग्रुप banega:बनेगा banegaa:बनेगा banao:बनाओ banana:बनाना bana:बना aur:और mein:में me:में kharcha:खर्चा kharchaa:खर्चा kharch:खर्च
kharche:खर्चे hua:हुआ huaa:हुआ hui:हुई jo:जो yani:यानी yaani:यानी matlab:मतलब ne:ने kiya:किया kiye:किए diya:दिया diye:दिए di:दी
rupaye:रुपये rupay:रुपये rupees:रुपये rupee:रुपया rupaya:रुपया paise:पैसे barabar:बराबर baanto:बांटो banto:बांटो beech:बीच
khana:खाना khaana:खाना khane:खाने khaane:खाने chai:चाय dinner:डिनर lunch:लंच hotel:होटल flight:फ़्लाइट ticket:टिकट cab:कैब taxi:टैक्सी
petrol:पेट्रोल bill:बिल total:टोटल add:ऐड karo:करो karna:करना kar:कर sab:सब sabhi:सभी log:लोग naam:नाम split:स्प्लिट
member:मेंबर members:मेंबर्स sau:सौ hazaar:हज़ार hazar:हज़ार lakh:लाख dedh:डेढ़ dhai:ढाई saadhe:साढ़े ya:या yeh:यह ye:ये woh:वह wo:वो
apna:अपना apne:अपने gaye:गए gaya:गया gayi:गई hoga:होगा honge:होंगे usme:उसमें usmein:उसमें isme:इसमें bhi:भी toh:तो nahi:नहीं
haan:हाँ kitna:कितना dena:देना lena:लेना dega:देगा degi:देगी baaki:बाकी baki:बाकी hissa:हिस्सा hisse:हिस्से wala:वाला wale:वाले
equally:बराबर expense:खर्च Rahul:राहुल Priya:प्रिया Sharma:शर्मा Singh:सिंह Asha:आशा Kabir:कबीर Meera:मीरा Dev:देव Goa:गोवा
Piyush:पीयूष Tyagi:त्यागी Sahu:साहू Guwahati:गुवाहाटी Bengaluru:बेंगलुरु Mumbai:मुंबई Delhi:दिल्ली Manali:मनाली Amit:अमित Neha:नेहा
maal:माल udhaar:उधार udhar:उधार jama:जमा wapas:वापस din:दिन baad:बाद tak:तक hafte:हफ़्ते mahine:महीने aaye:आए aaya:आया mile:मिले
mila:मिला liya:लिया liye:लिए bhej:भेज bheja:भेजा settle:सेटल due:ड्यू payment:पेमेंट cash:कैश bank:बैंक card:कार्ड cheque:चेक
traders:ट्रेडर्स trader:ट्रेडर stores:स्टोर्स store:स्टोर distributor:डिस्ट्रीब्यूटर distributors:डिस्ट्रीब्यूटर्स transport:ट्रांसपोर्ट
supplier:सप्लायर customer:कस्टमर vendor:वेंडर stock:स्टॉक discount:डिस्काउंट end:एंड kirana:किराना tickets:टिकट्स movie:मूवी
coffee:कॉफ़ी party:पार्टी rent:रेंट online:ऑनलाइन share:शेयर shares:शेयर्स percent:परसेंट save:सेव cancel:कैंसल confirm:कन्फ़र्म
Ramesh:रमेश Mohan:मोहन Naveen:नवीन Pooja:पूजा Raju:राजू Bala:बाला Kumar:कुमार flatmates:फ्लैटमेट्स weekend:वीकेंड studio:स्टूडियो
partners:पार्टनर्स demo:डेमो guest:गेस्ट`
  .split(/\s+/u).map(pair=>{const [latin,hindi]=pair.split(':');return [latin.toLowerCase(),hindi];}));
const latinConsonants=[['chh','छ'],['kh','ख'],['gh','घ'],['ch','च'],['jh','झ'],['th','थ'],['dh','ध'],['ph','फ'],['bh','भ'],['sh','श'],['k','क'],['g','ग'],['c','क'],['j','ज'],['t','त'],['d','द'],['n','न'],['p','प'],['b','ब'],['m','म'],['y','य'],['r','र'],['l','ल'],['v','व'],['w','व'],['s','स'],['h','ह'],['f','फ़'],['z','ज़'],['q','क़'],['x','क्स']];
const latinVowels=[['aa','आ','ा'],['ai','ऐ','ै'],['au','औ','ौ'],['ee','ई','ी'],['ii','ई','ी'],['oo','ऊ','ू'],['ou','औ','ौ'],['a','अ',''],['i','इ','ि'],['u','उ','ु'],['e','ए','े'],['o','ओ','ो']];
const vowelAt=(word,i)=>latinVowels.find(([latin])=>word.startsWith(latin,i));
function hindiWord(word,previous){
  const lower=word.toLowerCase();
  // “jo ki”, “yani ki”: the conjunction कि, not the possessive की.
  if(lower==='ki'&&/^(?:jo|yani|yaani|matlab|kyunki|taaki)$/iu.test(previous))return 'कि';
  // “Rahul aur me”: the speaker मैं, not the postposition में.
  if(lower==='me'&&/^(?:aur|and)$/iu.test(previous))return 'मैं';
  if(hindiWords[lower])return hindiWords[lower];
  let out='',i=0,afterConsonant=false;
  while(i<lower.length){
    const vowel=vowelAt(lower,i);
    if(vowel){
      const [latin,full]=vowel,last=i+latin.length===lower.length;
      // Hinglish writes a final long vowel short: raha → रहा, Tyagi → …गी, Sahu → …हू.
      const mark=last&&latin==='a'?'ा':last&&latin==='i'?'ी':last&&latin==='u'?'ू':vowel[2];
      out+=afterConsonant?mark:full;i+=latin.length;afterConsonant=false;continue;
    }
    const consonant=latinConsonants.find(([latin])=>lower.startsWith(latin,i));
    if(!consonant){out+=lower[i];i++;afterConsonant=false;continue;}
    const next=i+consonant[0].length;
    // n or m between a vowel and another consonant is the nasal dot: Bengaluru → बेंगलुरू, booking → बूकिंग.
    if(/^[nm]$/u.test(consonant[0])&&out&&!afterConsonant&&next<lower.length&&!vowelAt(lower,next)&&!/[yh]/u.test(lower[next])){out+='ं';i=next;continue;}
    out+=(afterConsonant?'्':'')+consonant[1];i=next;afterConsonant=true;
  }
  return out;
}
export function toDevanagari(text){
  let previous='';
  // Capitals such as UPI or GST stay as written.
  return String(text).normalize('NFC').replace(/[A-Za-z]+/gu,word=>{const hindi=word.length>1&&word===word.toUpperCase()?word:hindiWord(word,previous);previous=word;return hindi;}).replace(/\.(?!\d)/gu,'।');
}
// Mixed speech is presented in Roman Hinglish. Keep typed Hindi in its original script.
const DEVANAGARI=/[\u0900-\u0963\u0971-\u097f]/u;
export function shownWords(text,language,heard=''){
  const source=String(heard||text);
  const withoutHandles=source.replace(/@[a-z0-9_]+/giu,'');
  const mixed=DEVANAGARI.test(withoutHandles)&&(/[a-z]{2,}/iu.test(withoutHandles)||/स्प्लिट|एक़ुअल|इक्वल|कैब|ग्रुप/u.test(withoutHandles));
  if(language==='hinglish'||mixed)return toHinglish(source);
  if(!inHindi(language))return String(text);
  return toDevanagari(DEVANAGARI.test(heard)?numericAmounts(String(heard)):text);
}
// Words edited in Devanagari go back to the Latin words they were shown for; new Devanagari words are left for
// prepareWords to romanize, as typed Hindi always was.
export function sourceWords(edited,source,shown=toDevanagari(source)){
  const value=String(edited).normalize('NFC');
  if(source&&DEVANAGARI.test(source)&&!DEVANAGARI.test(shown)){
    const original=String(source).normalize('NFC').match(/@?[\p{L}\p{M}\p{N}_]+/gu)||[];
    const rendered=String(shown).match(/@?[\p{L}\p{M}\p{N}_]+/gu)||[];
    const back=new Map();
    if(original.length===rendered.length){
      rendered.forEach((word,i)=>{
        const key=word,prior=back.get(key);
        back.set(key,prior===undefined?original[i]:prior===original[i]?prior:null);
      });
      return value.replace(/@?[\p{L}\p{M}\p{N}_]+/gu,word=>back.get(word)??word);
    }
  }
  if(!DEVANAGARI.test(value)||!source)return value;
  const bare=word=>word.replace(/^["“'(]+/u,'').replace(/[,.;:!?।"”')]+$/u,'');
  const latin=String(source).split(/\s+/u).filter(Boolean),seen=String(shown).normalize('NFC').split(/\s+/u).filter(Boolean),back=new Map();
  // A capitalised spelling wins, so “Asha” the name is not lost to “asha” the word.
  const keep=(key,word)=>{const old=back.get(key);if(key&&(!old||!/^\p{Lu}/u.test(old)&&/^\p{Lu}/u.test(word)))back.set(key,word);};
  if(latin.length===seen.length)latin.forEach((word,i)=>keep(bare(seen[i]),bare(word)));
  for(const word of latin)keep(bare(toDevanagari(word)),bare(word));
  return value.replace(/[\u0900-\u0963\u0971-\u097f]+/gu,word=>back.get(word)??word).replace(/।(?!\d)/gu,'.');
}
