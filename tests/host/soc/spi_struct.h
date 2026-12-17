#pragma once
inline struct { struct { unsigned clk_equ_sysclk=0,clkdiv_pre=0,clkcnt_n=1; } clock; } GPSPI2;
inline constexpr unsigned getApbFrequency() { return 80000000; }
