const test = require('node:test');
const assert = require('node:assert/strict');
const { LANGUAGES, languageName, modelFor } = require('../src/languages');

test('every language has a name and a model', () => {
  assert.equal(LANGUAGES.length, 26);
  assert.deepEqual(LANGUAGES[0], { code: 'en', name: 'English' });
  assert.deepEqual(LANGUAGES[1], { code: 'bg', name: 'Bulgarian' });
  assert.equal(languageName('el'), 'Greek');
  assert.equal(modelFor('en').bundled, true);
  assert.equal(modelFor('de'), modelFor('fr'));
  assert.notEqual(modelFor('de'), modelFor('en'));
  assert.equal(modelFor('tr').live, true, 'Turkish is recognised while people talk');
  assert.ok(!modelFor('de').live && !modelFor('en').live);
  assert.equal(modelFor('nonsense'), modelFor('en'));
});
