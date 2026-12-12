#!/bin/bash
# Cycle 15 (WP7): proves the manual frame seek picks the same frame as decoding from the start.
# Run in a folder holding a.mp4 b.mp4 c.webm d.mp4 (see the generator lines in tracking/perf/2026-12-12-frame-seek.txt).
IN='-nostdin -hide_banner -threads 1 -filter_threads 1 -protocol_whitelist file,pipe -format_whitelist mov,matroska,webm'
diffs=0; total=0; told=0; tnew=0
for f in a.mp4 b.mp4 c.webm d.mp4; do
 for req in 0 33 1234 7999 8000 8334 10000 12345 25000 29950 30500 39000 59000; do
  sec=$(awk "BEGIN{print $req/1000}")
  s=$(date +%s%N); o=$(ffmpeg $IN -i $f -an -vf "select=gte(t\,$sec),showinfo,scale=320:180,setsar=1" -fps_mode vfr -frames:v 1 -q:v 3 -y old.jpg 2>&1 | grep -oE 'pts_time:[0-9.e+-]+' | head -1); e=$(date +%s%N); told=$((told+(e-s)/1000000))
  seek=$(awk "BEGIN{v=$req/1000-2; if(v<0)v=0; print v}")
  s=$(date +%s%N); n=$(ffmpeg $IN -ss $seek -copyts -start_at_zero -i $f -an -vf "select=gte(t\,$sec),showinfo,scale=320:180,setsar=1" -fps_mode vfr -frames:v 1 -q:v 3 -y new.jpg 2>&1 | grep -oE 'pts_time:[0-9.e+-]+' | head -1); e=$(date +%s%N); tnew=$((tnew+(e-s)/1000000))
  ho=$( [ -n "$o" ] && sha256sum old.jpg | cut -c1-12 ); hn=$( [ -n "$n" ] && sha256sum new.jpg | cut -c1-12 )
  total=$((total+1)); if [ "$o" != "$n" ] || [ "$ho" != "$hn" ]; then diffs=$((diffs+1)); echo "DIFF $f $req old=$o/$ho new=$n/$hn"; fi
  rm -f old.jpg new.jpg
 done
done
echo "cases=$total diffs=$diffs old_ms=$told new_ms=$tnew"
