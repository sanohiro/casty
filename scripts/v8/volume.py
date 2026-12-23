"""Report the PNG load at both ends in equivalent full images per replay."""
from collections import Counter,defaultdict
import json
from pathlib import Path
import sys

sys.dont_write_bytecode=True
from index_modes import indexed

def volumes(record,width,height,mode):
    frame=(width*3+1)*height
    worker=record['workerBytes']/frame
    receiver=record['pngCells']/(128*40)
    partial=record['hits'] if mode in ('areaFull','areaNext','areaFirst','areaCarry','areaPair','areaCarryReset','areaPairReset') else 0
    assert 0<=worker<=record['inflates']+partial
    assert receiver<=record['pngs']
    if partial:
        assert worker>=record['inflates']
    elif mode not in indexed:
        assert worker==record['inflates']
    assert record['pngs']==sum(e.get('png',0) for e in record['events'])
    return Counter(worker=worker,receiver=receiver,total=worker+receiver,
                   pngs=record['pngs'],rgbs=record['rgbs'],outputs=record['outputs'],
                   calls=record['inflates']+partial,MiB=record['bytes']*.75/1048576)

if __name__=='__main__':
    totals=defaultdict(Counter)
    def emit(scene,mode,run,values):
        print(json.dumps(dict(scene=scene,variant=mode,run=run,**{k:round(v,4) for k,v in values.items()})))
    for source in sys.argv[1:]:
        file=Path(source)
        width,height={'retina':(2560,1440),'fhd':(1920,1080)}.get(file.stem.split('-')[-1],(1280,720))
        for row in map(json.loads,file.read_text().splitlines()):
            run,mode=row.pop('run'),row.pop('variant')
            for name,record in row.items():
                result=volumes(record,width,height,mode)
                totals[run,mode].update(result)
                emit(name,mode,run,result)
    for (run,mode),total in totals.items():
        emit('all',mode,run,total)
