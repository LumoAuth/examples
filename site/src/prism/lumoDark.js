// Code block syntax theme: Geist dark (the app's background-100 #0a0a0a with
// gray-1000 text and the 900-step accents from vercel.com/geist/colors).
// Code blocks stay dark in both colour modes, like the website's article
// blocks, so one theme serves light and dark.
module.exports = {
  plain: {
    color: '#ededed',
    backgroundColor: '#0a0a0a',
  },
  styles: [
    {
      types: ['comment', 'prolog', 'doctype', 'cdata'],
      style: { color: '#8f8f8f', fontStyle: 'italic' },
    },
    {
      types: ['punctuation', 'operator'],
      style: { color: '#a0a0a0' },
    },
    {
      types: ['keyword', 'selector', 'important', 'atrule', 'rule'],
      style: { color: '#ff4d8d' },
    },
    {
      types: ['string', 'char', 'attr-value', 'regex', 'inserted', 'url'],
      style: { color: '#00ca52' },
    },
    {
      types: ['function', 'class-name', 'maybe-class-name'],
      style: { color: '#c472fb' },
    },
    {
      types: ['number', 'boolean', 'constant', 'symbol', 'builtin', 'entity'],
      style: { color: '#ff9900' },
    },
    {
      types: ['property', 'attr-name', 'tag', 'variable', 'parameter'],
      style: { color: '#47a8ff' },
    },
    {
      types: ['deleted'],
      style: { color: '#ff5e63' },
    },
    {
      types: ['namespace'],
      style: { opacity: 0.8 },
    },
    {
      types: ['bold'],
      style: { fontWeight: 'bold' },
    },
    {
      types: ['italic'],
      style: { fontStyle: 'italic' },
    },
  ],
};
