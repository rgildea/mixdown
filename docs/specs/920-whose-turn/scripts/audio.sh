cd /tmp/wt/audio
gen() {
  ffmpeg -v error -y -f lavfi -i "aevalsrc='(0.25+0.2*sin(2*PI*t/$3)+0.15*sin(2*PI*t/7.3+$2))*(0.4*sin(2*PI*(110+$2*9)*t)+0.25*sin(2*PI*(220+$2*13)*t)+0.12*(random(0)-0.5)*(1+sin(2*PI*2*t)))':s=44100:d=$1" -af "afade=t=in:d=6" -b:a 96k "$4.mp3"
}
gen 228 1 61 low_tide_mix2 &
gen 201 2 47 paper_lanterns_mix3 &
gen 254 3 83 glasshouse_mix2 &
gen 187 4 39 northbound_mix1 &
gen 142 5 53 coda_mix1 &
gen 216 6 71 salt_mix1 &
wait
ls -la
