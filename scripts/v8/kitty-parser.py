"""Feed local casty file commands to kitty's headless test screen."""
import base64
import json
import os
import re
import sys
import time
from kitty_tests import BaseTest, parse_bytes
from kitty.fast_data_types import load_png_data

scale = 1.5 if os.environ.get('FHD') else 2 if os.environ.get('RETINA') else 1
cw, ch = int(10*scale), int(18*scale)
width_px, height_px = 128*cw, 40*ch
screen = BaseTest().create_screen(cols=128, lines=42, cell_width=cw, cell_height=ch)
visible = {}
def check(payload, expected):
    for row, col, head in re.findall(rb'(?:\x1b\[(\d+);(\d+)H)?\x1b_G([^;]+);',payload):
        fields = dict(pair.split('=',1) for pair in head.decode().split(','))
        if 'a' not in fields:
            continue
        image_id = int(fields['i'])
        if fields['a']=='d':
            visible.pop(image_id,None)
        else:
            image = screen.grman.image_for_client_id(image_id)
            assert image and image['root_frame_data_loaded'] and image['refs.count'], (sequence,fields)
            width, height = image['width'], image['height']
            assert width == int(fields['c'])*cw and height == int(fields['r'])*ch
            data = image['data']
            if fields['f']=='24':
                assert len(data) == width*height*3
                rgba = bytearray(b'\xff')*(width*height*4)
                for channel in range(3):
                    rgba[channel::4] = data[channel::3]
                data = rgba
            visible[image_id] = ((int(col)-1)*cw,(int(row)-2)*ch,width,height,data,'z' in fields)
    pixels = bytearray(width_px*height_px*4)
    assert sum(not x[-1] for x in visible.values()) == 1
    for x,y,w,h,data,_ in sorted(visible.values(), key=lambda v:v[-1]):
        for i in range(h):
            pos = ((y+i)*width_px+x)*4
            pixels[pos:pos+w*4] = data[i*w*4:(i+1)*w*4]
    reference = load_png_data(base64.b64decode(expected))[0]
    if pixels != reference:
        i = next(k for k,(a,b) in enumerate(zip(pixels,reference)) if a!=b)
        raise AssertionError((sequence,i//4%width_px,i//4//width_px,i%4,pixels[i],reference[i],
                              {key:v[:4] for key,v in visible.items()}))

spans = bool(os.environ.get('PARSER_SPANS'))
print('ready',flush=True)
for sequence,line in enumerate(sys.stdin):
    command, expected = json.loads(line)
    payload = command.encode()
    if spans:
        entered = time.monotonic_ns()
    start = time.process_time_ns()
    parse_bytes(screen,payload)
    elapsed = time.process_time_ns()-start
    if spans:
        wall = time.monotonic_ns()-entered
    if expected:
        check(payload, expected)
    print(f'{elapsed} {wall}' if spans else elapsed,flush=True)
