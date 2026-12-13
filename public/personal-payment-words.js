import {numericAmounts} from './numbers.js';

// Normalize payment grammar while leaving people's names and literal handles intact.
export function personalPaymentWords(source) {
  return numericAmounts(source.normalize('NFKC'))
    .replace(/(?:\bvia\s+(?:UPI|cash|bank transfer)|\bby UPI|यूपीआई से)\s*[.!।]*$/iu,'')
    .replace(/(?:\bwapas|वापस)\s+(?=diye|diya|दिए|दिये|दिया)/giu,'back ')
    .trim().replace(/[.!।]+$/u,'');
}
export function personalPaymentParts(source) {
  const words=personalPaymentWords(source);
  const receipt=words.match(/^(?:mujhe|मुझे)\s+(.+?)\s+(?:se|से)\s+(.+?)\s+(?:mile|mila|मिले|मिला)$/iu);
  const sent=words.match(/^(?:(?:maine|मैंने)\s+)?(.+?)\s+(?:ko|को)\s+(.+?)\s+(?:(back|repay)\s+)?(?:kar\s+)?(?:diye|diya|दिए|दिये|दिया)(?:\s+(?:the|थे|hain|हैं))?$/iu);
  return {words,receipt,sent};
}
