#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <cmath>
#include <functional>
#include <string>
#include <utility>
struct String {
  std::string s;
  String() = default;
  String(const char* x) : s(x ? x : "") {}
  String(const std::string& x) : s(x) {}
  String(size_t x) : s(std::to_string(x)) {}
  String(int x) : s(std::to_string(x)) {}
  String(double x, int decimals) {
    char buffer[80];
    std::snprintf(buffer, sizeof(buffer), "%.*f", decimals, x);
    s = buffer;
  }
  size_t length() const { return s.size(); }
  const char* c_str() const { return s.c_str(); }
  bool startsWith(const char* x) const { return s.rfind(x, 0) == 0; }
  bool endsWith(const char* x) const { size_t n = std::strlen(x); return n <= s.size() && s.compare(s.size()-n,n,x) == 0; }
  int indexOf(char x, size_t i = 0) const { auto at=s.find(x,i); return at==s.npos ? -1 : int(at); }
  int indexOf(const char* x, size_t i = 0) const { auto at=s.find(x,i); return at==s.npos ? -1 : int(at); }
  String substring(size_t from, size_t to = std::string::npos) const { return from >= s.size() ? String() : String(s.substr(from,to-from)); }
  void toCharArray(char* dst, size_t cap) const { std::snprintf(dst,cap,"%s",s.c_str()); }
  void trim() {
    auto start = s.find_first_not_of(" \r\t\n");
    auto end = s.find_last_not_of(" \r\t\n");
    s = start == s.npos ? "" : s.substr(start, end-start+1);
  }
  void remove(size_t pos) { s.resize(pos); }
  char operator[](size_t pos) const { return s[pos]; }
  bool concat(char value) { s += value; return true; }
  String& operator+=(char value) { s += value; return *this; }
  bool operator==(const String& b) const { return s == b.s; }
  bool operator!=(const String& b) const { return !(*this==b); }
  friend String operator+(const String& a,const String& b) { return a.s+b.s; }
};
inline uint64_t hostClock = 100000;
inline uint32_t millis() { return hostClock / 1000; }
inline void delay(unsigned ms) { hostClock += ms * 1000; }
inline bool hostStatusPressed = false;
inline uint32_t hostTouchIdle = 10000;
inline uint32_t hostTouchLeft = 10000, hostTouchRight = 10000;
inline uint32_t touchRead(int pin) {
  if (pin == 4) return hostTouchLeft;
  if (pin == 6) return hostTouchRight;
  return pin == 5 ? (hostStatusPressed ? 12000 : hostTouchIdle) : 0;
}
inline float temperatureRead() { return 32.5f; }
inline struct { void begin(int){} void println(const char*){} template<class... T> void printf(const char*,T...){} } Serial;
inline struct {
  unsigned getFlashChipSize() const { return 4*1024*1024; }
  unsigned getPsramSize() const { return 2*1024*1024; }
} ESP;
