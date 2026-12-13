import {numericAmounts} from './numbers.js';
export const purposeAliases=[
  ['dinner','khana','khane','खाना','खाने'],
  ['repair','repairs','marammat','मरम्मत'],
  ['lunch','dopahar','दोपहर'],
  ['cab','taxi','कैब','टैक्सी'],
  ['tea','chai','चाय'],
  ['snacks','nashta','नाश्ता','नाश्ते']
];
export function personalCorrectionWords(source) {
  let text=numericAmounts(source.trim()).replace(/[.!।]+$/u,'');
  const ordinals={pehle:'first',pehla:'first',पहले:'first',पहला:'first',doosra:'second',dusra:'second',दूसरा:'second',teesra:'third',तीसरा:'third'};
  text=text.replace(/(?<![\p{L}\p{M}])(?:pehle|pehla|पहले|पहला|doosra|dusra|दूसरा|teesra|तीसरा)(?![\p{L}\p{M}])/giu,w=>ordinals[w.toLowerCase()]);
  let match=text.match(/^(first|second|third)\s+(?:expense|bill|kharcha|खर्चा|खर्च|बिल)\s+(.+?)\s+(?:kar do|कर दो)$/iu);
  if(match)return 'change '+match[1]+' expense to '+match[2];
  match=text.match(/^(.+?)\s+(?:ko|को)\s+(.+?)\s+(?:se hata do|से हटा दो)$/iu);
  if(match)return 'remove '+match[1]+' from '+match[2];
  match=text.match(/^(?:actually\s+)?(.+?)\s+(?:ka payment|ke paise|के पैसे)\s+(.+?)\s+(?:ne kiya tha|ने दिए थे|ne diye the)$/iu);
  if(match)return match[2]+' paid for '+match[1];
  match=text.match(/^(first|second|third)\s+(?:bill|expense|wale|बिल|खर्चे|खर्च|वाले)\s+(?:mein|में)\s+(.+?)\s+(?:tip add karo|रुपये टिप जोड़ो|टिप जोड़ो)$/iu);
  if(match)return 'add '+match[2]+' tip to '+match[1]+' expense';
  match=text.match(/^(?:actually\s+)?(.+?)\s+(?:ne payment ki|ने पेमेंट की|ने भुगतान किया)\s+(?:thi|tha|थी|था)$/iu);
  if(match)return match[1]+' paid for the expense';
  return text;
}
