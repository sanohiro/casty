"""Generate isolated hot-loop substitutions for the lab's validated base."""
def loop(code, variant):
    start=code.index('      for (;;) {\n        const entry=lit')
    end=code.index('\n    }\n    ',start)
    wide=variant in ('wideLoop','splitLoop','packedLoop')
    if wide:
        code=code.replace('  const blocks=[];', '''  const blocks=[];
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);''')
        start=code.index('      for (;;) {\n        const entry=lit')
        end=code.index('\n    }\n    ',start)
    # The validated zlib stream includes a four-byte Adler trailer.
    load='view.getUint32(cursor>>>3,true)' if wide else '(data[j]|data[j+1]<<8|data[j+2]<<16)'
    read='('+load+'>>>(cursor&7))'
    body='''      let cursor=bit;
      for (;;) {
        let j=cursor>>>3;
        const entry=lit[READ&lm];
        if (!entry || cursor>=data.length*8) throw Error('Invalid literal');
        cursor+=entry&15;
        if (entry<4096) { out++; continue; }
        const i=(entry>>>4)-257;
        if (i<0) break;
        const extra=i<8 || i===28 ? 0 : (i>>2)-1;
        j=cursor>>>3;
        const bits=READ;
        out+=lengths[i]+(bits&((1<<extra)-1));
        cursor+=extra;
        j=cursor>>>3;
        const skip=dist[SECOND&dm];
        if (!skip) throw Error('Invalid distance');
        cursor+=skip;
      }
      bit=cursor;'''
    # At most five length bits and fifteen distance-code bits remain.
    if variant in ('splitLoop','packedLoop'):
        body=body.replace('SECOND','(bits>>>extra)')
    if wide:
        body=body.replace('        let j=cursor>>>3;\n','').replace('        j=cursor>>>3;\n','')
    code=code[:start]+body.replace('READ',read).replace('SECOND',read)+code[end:]
    if variant=='packedLoop':
        # Pack the extra count and base length in the literal/length table.
        code=code.replace('new Uint16Array(1<<width)','new Uint32Array(1<<width)')
        code=code.replace(': (i<<4)|n;', ''': i<=256 ? (i<<4)|n :
      ((lengths[i-257]||0)<<13) | ((i<265 || i===285 ? 0 : ((i-257)>>2)-1)<<4) | n;''')
        code=code.replace('''        const i=(entry>>>4)-257;
        if (i<0) break;
        const extra=i<8 || i===28 ? 0 : (i>>2)-1;''','''        if (entry<8192) break;
        const extra=(entry>>>4)&7;''').replace('out+=lengths[i]+','out+=(entry>>>13)+')
        assert 'entry>>>13' in code and '<<13' in code
    return code

def pair(code,variant):
    """Use the same buffered bits for two symbols or one entire match."""
    code=loop(code,'splitLoop')
    head='''        const word=view.getUint32(cursor>>>3,true) >>> (cursor&7);
        let entry=lit[word&lm];'''
    code=code.replace('        const entry=lit[(view.getUint32(cursor>>>3,true)>>>(cursor&7))&lm];',head)
    if variant in ('pairLoop','bothLoop'):
        # At least 25 bits are available. A second symbol needs at most 15.
        code=code.replace('        cursor+=entry&15;', '''        if (entry<4096 && (entry&15)<=10) {
          const n=entry&15;
          cursor+=n;
          out++;
          entry=lit[(word>>>n)&lm];
          if (!entry) throw Error('Invalid second symbol');
        }
        cursor+=entry&15;''')
    if variant in ('matchLoop','bothLoop'):
        # A first match fits when 25 >= code bits + length bits + distance bits.
        code=code.replace('      let cursor=bit;', '''      const budget=25-(32-Math.clz32(dm));
      let cursor=bit;''')
        code=code.replace('        const bits=(view.getUint32(cursor>>>3,true)>>>(cursor&7));',
                          '''        const bits=used+extra<=budget ? word>>>used :
          (view.getUint32(cursor>>>3,true)>>>(cursor&7));''')
        code=code.replace('        let entry=lit[word&lm];','        const first=cursor;\n        let entry=lit[word&lm];')
        code=code.replace('        const bits=used','        const used=cursor-first;\n        const bits=used')
        assert 'const bits=used' in code
    assert 'let entry=lit[word&lm]' in code
    return code

def separate(code,variant):
    """Move the symbol loop outside fastIndex and keep the bit cursor local."""
    import textwrap
    start=code.index('      const lm=lit.length-1')
    end=code.index('      bit=cursor;',start)
    body=textwrap.indent(textwrap.dedent(code[start:end]),'  ')
    code=code[:start]+'''      const result=scanSymbols(data,view,lit,dist,bit,out);
      bit=result.bit;
      out=result.out;
'''+code[end+len('      bit=cursor;\n'):]
    code+='\nfunction scanSymbols(data,view,lit,dist,bit,out) {\n'+body+'  return {bit:cursor,out};\n}\n'
    if variant=='separateShape':
        code=code.replace('const blocks=[];', 'const blocks=[null]; blocks.length=0;')
    if variant=='separateState':
        code=code.replace('const blocks=[];', 'const blocks=[]; const result={bit:0,out:0};')
        code=code.replace('const result=scanSymbols(data,view,lit,dist,bit,out);',
                          'scanSymbols(data,view,lit,dist,bit,out,result);')
        code=code.replace('function scanSymbols(data,view,lit,dist,bit,out)',
                          'function scanSymbols(data,view,lit,dist,bit,out,result)')
        code=code.replace('  return {bit:cursor,out};','  result.bit=cursor; result.out=out;')
    return code
