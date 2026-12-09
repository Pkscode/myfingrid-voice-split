import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchNames,simplifyName,soundKey,jaroWinkler} from '../public/name-match.js';

const people=[{id:'rahul',name:'Rahul Sharma'},{id:'priya',name:'Priya'},{id:'neha',name:'Neha Gupta'},{id:'amit',name:'Amit'},{id:'amit-das',name:'Amit Das'},{id:'sharma-traders',name:'Sharma Traders',aliases:['Sharma ji']}];
const ids=list=>list.map(person=>person.id);

test('honorifics, titles and Hindi script are simplified before matching',()=>{
  assert.equal(simplifyName('Mr. Amit Das ji'),'amit das');
  assert.equal(simplifyName('Ramesh bhaiya'),'ramesh');
  assert.equal(simplifyName('Didi'),'didi','a name made only of an honorific is kept');
  assert.deepEqual(ids(matchNames('राहुल',people).exact),['rahul']);
  assert.deepEqual(ids(matchNames('प्रिया जी',people).exact),['priya']);
  assert.deepEqual(ids(matchNames('Shri Amit Das',people).exact),['amit-das']);
  assert.deepEqual(ids(matchNames('Das',people).exact),['amit-das'],'a surname is never converted to a number');
});
test('exact names and aliases resolve; shared names stay ambiguous for the caller to ask',()=>{
  assert.deepEqual(ids(matchNames('neha',people).exact),['neha']);
  assert.deepEqual(ids(matchNames('Rahul Sharma',people).exact),['rahul']);
  assert.deepEqual(ids(matchNames('Amit',people).exact),['amit','amit-das']);
  assert.deepEqual(ids(matchNames('Sharma ji',people).exact),['rahul','sharma-traders']);
});
test('sound-alike names are suggestions only and never resolve',()=>{
  for(const [heard,id] of [['Rahool',  'rahul'],['Pria','priya'],['Nehaa','neha'],['Rahool Sharma','rahul']]){
    const result=matchNames(heard,people);
    assert.deepEqual(result.exact,[],heard);
    assert.equal(result.suggestions[0].person.id,id,heard);
    assert.ok(result.suggestions[0].score>=.88,heard);
  }
  for(const heard of ['Zoya','Ramesh bhai','near',''])assert.deepEqual(matchNames(heard,people),{exact:[],suggestions:[]},heard);
  assert.ok(matchNames('Rahool',people).suggestions.length<=3);
});
test('sound keys and Jaro-Winkler scores match known values',()=>{
  assert.equal(soundKey('Nehaa'),soundKey('Neha'));
  assert.equal(soundKey('Pooja'),soundKey('Puja'));
  assert.equal(soundKey('Zoya'),soundKey('Joya'));
  assert.equal(soundKey('Phatima'),soundKey('Fatima'));
  assert.equal(jaroWinkler('martha','marhta').toFixed(3),'0.961');
  assert.equal(jaroWinkler('dixon','dicksonx').toFixed(3),'0.813');
  assert.equal(jaroWinkler('same','same'),1);
  assert.equal(jaroWinkler('abc',''),0);
});
