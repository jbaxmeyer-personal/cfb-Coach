#!/bin/sh
# Cache-bust: GitHub Pages caches files for ~10 min, and phones hold onto JS modules.
# Run before committing a change so browsers fetch the new files.
V=$(date +%s)
sed -i -E "s#(css/style\.css|js/main\.js)(\?v=[0-9]+)?\"#\1?v=$V\"#g" index.html
sed -i -E "s#from '\./([a-z]+\.js)(\?v=[0-9]+)?'#from './\1?v=$V'#g" js/*.js
echo "version $V"
