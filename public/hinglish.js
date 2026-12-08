import {digits} from './language.js';
import {hindiNumberRoman, numericAmounts} from './numbers.js';
const words={...hindiNumberRoman,
  ग्रुप:'group',समूह:'group',बनाओ:'banao',बनाएं:'banaiye',नाम:'naam',का:'ka',जोड़ो:'jodo',जोड़ें:'jodiye',खोलो:'kholo',दिखाओ:'dikhao',में:'mein',सदस्य:'members',गोवा:'Goa',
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
