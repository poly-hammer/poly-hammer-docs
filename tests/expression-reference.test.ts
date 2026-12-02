import assert from 'node:assert/strict';
import test from 'node:test';
import { readExpression, searchExpressions, type Reference } from '../lib/expression-reference';

const sample = { curve: 'testBlinkL', region: 'eye', side: 'left', cue: 'blink lid closure', source: 'https://example.com/left',
  description: 'Closes the lid.\n\n> Dependent Control Curves: CTRL_expressions_testJaw', hierarchicalSolve: true,
  dependencies: ['testJaw'], fixture_rows: [], visuals: [{frames:[0,3,7],size:[436,144],mimeType:'image/webp' as const,data:'exampleImage'}] };
const ref: Reference = {schema:1,snapshot:'fixture',expressions:[sample,{...sample,curve:'testBlinkR',side:'right'}]};
test('search ranks exact IDs, filters side and returns bounded text matches', () => {
  assert.equal(searchExpressions(ref,'CTRL_expressions_TESTBLINKL',0,2).total,1);
  assert.deepEqual(searchExpressions(ref,'left eyelids',0,1).results.map(row=>row.curve),['testBlinkL']);
  assert.equal(searchExpressions(ref,'blink',0,1).nextOffset,1);
  assert.equal(searchExpressions(ref,'blink',1,1).nextOffset,null);
  assert.equal(searchExpressions(ref,'left ankle',0,5).total,0);
  assert(!JSON.stringify(searchExpressions(ref,'blink',0,5)).includes('exampleImage'));
});
test('exact read preserves dependencies and only sends requested media', () => {
  const record=readExpression(ref,'testBlinkL',false);
  assert.equal(record.content.length,1);
  const item=record.content[0];
  assert(item.type==='text');
  const text=JSON.parse(item.text);
  assert.equal(text.description,'Closes the lid.');
  assert.deepEqual(text.listedDependencies,['testJaw']);
  assert.equal(text.hierarchicalSolve,true);
  assert.equal(readExpression(ref,'testBlinkL',true).content[1].type,'image');
  assert(readExpression(ref,'testBlink',false).isError);
});
