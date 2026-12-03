#ifndef TRIADD_FFI_H
#define TRIADD_FFI_H
#include <stdbool.h>
#include <stdint.h>
// All functions return a heap C string (free with triadd_string_free) or NULL on error.
void  triadd_string_free(char *p);
char *triadd_round_json(const char *seed, bool subtractive, uint32_t index);
char *triadd_apply_json(const char *match_json, bool slot_two, const char *result_json);
char *triadd_submit_json(const char *seed, bool subtractive, uint32_t index, uint32_t x, uint32_t y, uint32_t streak);
char *triadd_new_match_json(const char *seed, bool subtractive, uint32_t total_rounds, const char *name1, const char *name2);
#endif
