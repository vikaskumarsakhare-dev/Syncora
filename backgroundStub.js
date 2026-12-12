// background.js की जगह तब रखी जाती है जब पृष्ठभूमि-सेवा वाली लाइब्रेरी इस build में नहीं जुड़ सकी।
// ऐप सामान्य रूप से चलता है; बस दूसरे ऐप में जाने पर Android काम रोक सकता है।
export const available = false;
export async function begin() {}
export function end() {}
export async function keepAlive(title, fn) { return fn(); }
export function progress() {}
