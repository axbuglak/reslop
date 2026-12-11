'use strict';

// The style ids of the theme `code` section for the capture names of the
// `highlights` queries of tree-sitter. A name that is not here is tried
// without its last part (`keyword.function.lua` -> `keyword.function` ->
// `keyword`); `null` or an unknown capture leaves the text as it was.
const STYLES = {
  keyword: 'keyword',
  'keyword.function': 'storage',
  'keyword.type': 'storage',
  'keyword.modifier': 'storage',
  'keyword.return': 'control',
  'keyword.conditional': 'control',
  'keyword.conditional.ternary': 'operator',
  'keyword.repeat': 'control',
  'keyword.exception': 'control',
  'keyword.coroutine': 'control',
  'keyword.directive': 'decorator',
  string: 'string',
  'string.escape': 'escape',
  'string.regexp': 'regex',
  character: 'string',
  'character.special': 'escape',
  comment: 'comment',
  number: 'number',
  boolean: 'literal',
  constant: 'constant',
  'constant.builtin': 'literal',
  function: 'function',
  'function.method': 'method',
  constructor: 'className',
  type: 'type',
  'type.definition': 'className',
  module: 'className',
  variable: 'plain',
  'variable.builtin': 'literal',
  'variable.parameter': 'parameter',
  'variable.member': 'property',
  property: 'property',
  field: 'property',
  attribute: 'decorator',
  tag: 'tag',
  'tag.attribute': 'attr',
  'tag.delimiter': 'punct',
  operator: 'operator',
  punctuation: 'punct',
  'markup.heading': 'storage',
  'markup.raw': 'string',
  'markup.raw.block': null,
  'markup.link': 'function',
  'markup.link.url': 'string',
  'markup.list': 'punct',
  'markup.quote': 'comment',
};

// The style id of a capture name, or `null` when the name is not known
const styleOf = (name) => {
  let key = `${name}`;
  while (key) {
    if (Object.hasOwn(STYLES, key)) return STYLES[key];
    const dot = key.lastIndexOf('.');
    key = dot < 0 ? '' : key.slice(0, dot);
  }
  return null;
};

module.exports = { STYLES, styleOf };
