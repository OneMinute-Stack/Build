import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { parseDesign, designDiagnostics, createDesign, applyDesignOperation, flattenNodes } from '../../../../src/services/designs/model.ts';
import { buttonDesigns } from '../../../../src/services/designs/library/buttons.ts';
import { instantiateDesignTree } from '../../../../src/services/designs/componentInsertion.ts';
const skill = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(skill, '../../..');
const [command, input, output] = process.argv.slice(2);
const documentFor = (node, mode) => ({version:1,id:'batch-preview-document',name:'Component preview',revision:0,target:'web',nodes:[{...structuredClone(node),appearanceMode:mode}],assets:[],components:[],prototype:{entryScreenId:null,interactions:[]}});
export function validateBatch(batch) {
 assert.ok(Array.isArray(batch) && batch.length > 0, 'Batch must be a nonempty array of catalog entries');
 const ids=new Set(); let appearances=0;
 for (const entry of batch) {
  assert.match(entry.id,/^[a-zA-Z0-9-]{1,64}$/); assert.ok(!ids.has(entry.id),'Duplicate catalog ID');ids.add(entry.id);
  assert.ok(typeof entry.name==='string' && entry.name.trim());
  assert.ok(['Buttons','Badges','Cards','Authentication','Forms','Navigation','Hero','Pricing','Animated','3D'].includes(entry.category));
  assert.equal(typeof entry.description,'string');assert.ok(Number.isFinite(entry.newest));assert.equal(typeof entry.trending,'boolean');
  if(entry.source) for(const key of ['name','url','license','licenseUrl']) assert.ok(typeof entry.source[key]==='string' && entry.source[key].trim(),`Missing source ${key}`);
  assert.ok(Boolean(entry.node)!==Boolean(entry.items),'Supply node or items, not both');
  const items=entry.items ?? [{id:entry.id,name:entry.name,node:entry.node}];
  assert.ok(Array.isArray(items) && items.length>0);const itemIds=new Set();
  for(const item of items) {
   assert.match(item.id,/^[a-zA-Z0-9-]{1,64}$/);assert.ok(!itemIds.has(item.id),'Duplicate collection item ID');itemIds.add(item.id);
   assert.ok(typeof item.name==='string' && item.name.trim());
   for(const mode of ['light','dark']) {
    try {
     const node=mode==='light' ? item.lightNode ?? item.node : item.node;
     const doc=parseDesign(documentFor(node,mode));
     const issues=designDiagnostics(doc); assert.deepEqual(issues,[],issues.join('; '));
     assert.deepEqual(parseDesign(JSON.parse(JSON.stringify(doc))),doc);
     assert.ok(flattenNodes(doc.nodes).every(layer=>!layer.locked), 'Generated layers must be editable');
     const instance=instantiateDesignTree(doc.nodes[0],crypto.randomUUID());
     let inserted=applyDesignOperation(createDesign('Insertion check','web'),{type:'paste',nodes:[instance],parentId:null});
     assert.deepEqual(designDiagnostics(inserted),[]);
     const text=flattenNodes(inserted.nodes).find(layer=>layer.kind==='text');
     if(text) {
      inserted=applyDesignOperation(inserted,{type:'patch',ids:[text.id],patch:{text:'Editable sample'}});
      assert.equal(flattenNodes(inserted.nodes).find(layer=>layer.id===text.id).text,'Editable sample');
     }
     assert.deepEqual(parseDesign(JSON.parse(JSON.stringify(inserted))),inserted);
     appearances++;
    } catch(error) {throw new Error(`${entry.id}/${item.id}/${mode}: ${error.message}`);}
   }
  }
 }
 return {entries:batch.length,appearances,schema:true,diagnostics:true,jsonRoundTrip:true,insertionAndTextEditing:true};
}
if(command==='examples') {
 const fixtures=JSON.parse(await readFile(resolve(skill,'examples/shadcn/fixtures.json'),'utf8'));
 const provenance=kind=>({name:'shadcn/ui',url:`https://github.com/shadcn-ui/ui/blob/c666d3cf934de461faf5ebfb24717cf06ab3bbd5/apps/v4/registry/new-york-v4/ui/${kind}.tsx`,license:'MIT',licenseUrl:'https://github.com/shadcn-ui/ui/blob/c666d3cf934de461faf5ebfb24717cf06ab3bbd5/LICENSE.md'});
 const batch=[{id:'essential-buttons',name:'Essential Buttons',category:'Buttons',description:'',newest:1,trending:false,items:buttonDesigns.filter(item=>['soft-metallic','split-action'].includes(item.id))},
 {id:'badge-example',name:'Status badge',category:'Badges',description:'',newest:2,trending:false,node:fixtures['badge-default'],source:provenance('badge')},
 {id:'card-example',name:'Project overview',category:'Cards',description:'',newest:3,trending:false,node:fixtures['card-400'],source:provenance('card')}];
 validateBatch(batch);
 await writeFile(resolve(skill,'examples/successful-components.json'),JSON.stringify(batch,null,2)+'\n');
 const model=await readFile(resolve(root,'src/services/designs/model.ts'),'utf8');
 await writeFile(resolve(skill,'references/schema.ts'), '// Generated from the live model. Read parseDesign for constraints.\nimport type { DesignIconName } from \"../../../../src/services/designs/icons.ts\";\n'+model.slice(model.indexOf('export type DesignTarget'),model.indexOf('export type DesignOperation')));
 console.log('Refreshed actual schema and successful component examples.');
} else if(command==='validate') {
 assert.ok(input && output,'Usage: batch.mjs validate input.json output-directory');
 const batch=JSON.parse(await readFile(resolve(input),'utf8'));const report=validateBatch(batch);
 await mkdir(resolve(output),{recursive:true});
 await writeFile(resolve(output,'batch.json'),JSON.stringify(batch,null,2)+'\n');
 await writeFile(resolve(output,'validation.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({...report,previewInput:resolve(output,'batch.json')}));
} else if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 throw new Error('Usage: batch.mjs examples | validate input.json output-directory');
}
