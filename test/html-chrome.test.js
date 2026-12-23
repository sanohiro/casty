import test from 'node:test';
import assert from 'node:assert/strict';
import { chromeRows, toolbarActionAt, modalRect, modalAction, menuLayout, menuAction, chromeDocument } from '../lib/html-chrome.js';
import { cellToPixel, pixelToViewport } from '../lib/input.js';
import { layoutTabs } from '../lib/tabbar.js';

const g={cols:100,rows:40,cellWidth:9,cellHeight:18};

test('graphic chrome maintains top four rows and translates mouse coordinates',()=>{
  assert.equal(chromeRows(g.rows),4);
  assert.equal(chromeRows(5),2);
  assert.deepEqual(cellToPixel(1,5,9,18,1,4),{x:4.5,y:9});
  assert.deepEqual(pixelToViewport(4.5,81,18,1,4),{x:4.5,y:9});
  assert.equal(toolbarActionAt(1,100),'back');
  assert.equal(toolbarActionAt(9,100),'reload');
  assert.equal(toolbarActionAt(99,100),'menu');
  assert.equal(toolbarActionAt(60,100),'url_bar');
});

test('modal buttons cover only the rendered button row, not underlying page',()=>{
  const r=modalRect(g);
  assert.equal(modalAction(r,r.col,r.row,'confirm'),'body');
  assert.equal(modalAction(r,r.col,r.row+r.height-1,'confirm'),'cancel');
  assert.equal(modalAction(r,r.col+r.width-1,r.row+r.height-1,'confirm'),'accept');
  assert.equal(modalAction(r,r.col-1,r.row,'confirm'),null);
  assert.equal(modalAction(r,r.col,r.row+r.height-1,'alert'),'accept');
  assert.equal(modalAction(r,r.col,r.row+r.height-3,'prompt'),'input');
});

test('HTML is escaped and has no script/network access; native prompt remains editable',()=>{
  const tab={id:'a',title:'<img src=x onerror=alert(1)>',url:'https://example.test/'};
  const tabs=new Map([['a',tab]]);
  const layout=layoutTabs(tabs,tab,g.cols,'dark');
  const html=chromeDocument(g,{tabs:[tab],active:'a',layout,scheme:'dark',
    bar:{mode:'dialog',address:'https://example.test/?x=<script>',dialog:{
      type:'prompt',message:'<script>alert(1)</script>',value:'<b>default</b>',cursor:14,selectAll:true}}});
  assert.ok(html.includes('default-src \'none\''));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;b&gt;default&lt;/b&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('Cancel · Esc'));
  assert.ok(html.includes('OK · Enter'));
});


test('right toolbar menu and bookmarks reserve distinct hit targets',()=>{
  assert.equal(toolbarActionAt(94,100),'bookmarks');
  assert.equal(toolbarActionAt(92,100),'url_bar');
  assert.equal(toolbarActionAt(17,20),'menu');
  assert.equal(toolbarActionAt(14,20),'bookmarks');
  const items = [{action:'bookmarks',label:'Bookmarks'}, {action:'settings',label:'Settings'}];
  const layout = menuLayout(g,items,0);
  assert.equal(layout.rect.col,71);
  assert.equal(menuAction(layout,100,5),'bookmarks');
  assert.equal(menuAction(layout,100,7),'settings');
  assert.equal(menuAction(layout,70,5),null);
  const tiny=menuLayout({...g,rows:6},Array.from({length:11},(_,i)=>({action:String(i)})),10);
  assert.equal(menuAction(tiny,100,6),'10');
  const html=chromeDocument(g,{bar:{mode:'menu',menu:items,menuIndex:1}});
  assert.ok(html.includes('class="popup"'));
  assert.ok(html.includes('title="Bookmarks"'));
  assert.ok(html.includes('title="Menu"'));
  assert.ok(html.includes('>Settings</div>'));
});
