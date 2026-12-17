#pragma once
#include <cstddef>
#include <cstdlib>
#define MALLOC_CAP_SPIRAM 1
#define MALLOC_CAP_8BIT 2
inline void* heap_caps_malloc(size_t n,int){return std::malloc(n);}
#define MALLOC_CAP_INTERNAL 4
#define MALLOC_CAP_DMA 8
inline void heap_caps_free(void* p) { std::free(p); }
inline size_t heap_caps_get_free_size(int caps) {
  return caps & MALLOC_CAP_SPIRAM ? 1600 * 1024 : 210 * 1024;
}
