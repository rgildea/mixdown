#!/bin/sh
# Synthetic "songs": a bass sine, a chord, noise "drums" pulsing at 2 Hz, under a section envelope.
env='(0.25+0.75*(gt(mod(t,32),16)))*(0.6+0.4*sin(2*PI*t/45))'
song() { # $1 out, $2 gain, $3 extra filter
  ffmpeg -y -loglevel error -f lavfi -i "aevalsrc='$2*($env)*(0.5*sin(2*PI*55*t)+0.25*sin(2*PI*220*t)+0.18*sin(2*PI*277*t)+0.15*sin(2*PI*330*t)+0.35*(random(0)-0.5)*exp(-12*mod(t,0.5)))|$2*($env)*(0.5*sin(2*PI*55*t)+0.25*sin(2*PI*220.6*t)+0.18*sin(2*PI*277.4*t)+0.15*sin(2*PI*330.3*t)+0.35*(random(1)-0.5)*exp(-12*mod(t,0.5)))':s=44100:d=150" $3 -c:a libmp3lame -b:a 192k "$1"
}
song mix1.mp3 0.6 ""
song mix2.mp3 0.66 "-af treble=g=3"
song ref.mp3 2.5 "-af acompressor=threshold=0.05:ratio=8:attack=5:release=80:makeup=8,alimiter=limit=0.89"
