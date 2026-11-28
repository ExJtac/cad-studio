from pathlib import Path
a=Path('verification/ellipse-origin.pgm').read_bytes();b=Path('verification/ellipse-translated.pgm').read_bytes();assert a==b,'translated ellipse PDF raster differs from origin after fit at identical physical scale'
print('Poppler PDF raster for origin and translated 1e16 ellipse matches exactly at 254 dpi')
