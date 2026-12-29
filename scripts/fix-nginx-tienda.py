#!/usr/bin/env python3
"""Corrige la linea de location de nginx dejando el comentario FUERA de la
directiva (nunca entre el patron y la '{')."""
path = "/etc/nginx/sites-enabled/neromvp"
with open(path, encoding="utf-8") as f:
    src = f.read()

bad = 'location ~ "^/(producto/[^/]+|c/[^/]+|tienda/[^/]+)/?$" # NERO-TIENDA-PRERENDER {'
good = (
    '# NERO-TIENDA-PRERENDER: tienda/<username> se sirve prerenderizada a bots\n'
    '    location ~ "^/(producto/[^/]+|c/[^/]+|tienda/[^/]+)/?$" {'
)

if bad in src:
    src = src.replace(bad, good, 1)
    with open(path, "w", encoding="utf-8") as f:
        f.write(src)
    print("fixed: comentario movido fuera de la directiva")
elif good in src:
    print("ya estaba corregido")
else:
    raise SystemExit("ERROR: no se encontro la linea a corregir")
