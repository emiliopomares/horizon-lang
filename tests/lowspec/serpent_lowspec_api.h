/*
 * serpent_lowspec_api.h — test stub matching the canonical lowspec runtime API header.
 */
#ifndef SERPENT_LOWSPEC_API_H
#define SERPENT_LOWSPEC_API_H

#include <stdint.h>
#include <stdbool.h>
#include "hz_lowspec_rt.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ---- Canvas2D (manifest type "Canvas2D") ---- */
void Serpent_Canvas2D_begin(int16_t w, int16_t h);
void Serpent_Canvas2D_clear(int32_t rgba);
void Serpent_Canvas2D_fillRect(int16_t x, int16_t y, int16_t w, int16_t h, int32_t rgba);
void Serpent_Canvas2D_drawText(int16_t x, int16_t y, const char *text, int32_t rgba, int16_t scale);
void Serpent_Canvas2D_drawInt(int16_t x, int16_t y, int32_t value, int32_t rgba, int16_t scale);
void Serpent_Canvas2D_present(void);

/* ---- AudioControl (manifest type "AudioControl") ---- */
void Serpent_AudioControl_playNote(const char *patch, int32_t midi, hz_f32 vol);

/* ---- InputControl (manifest type "InputControl") ---- */
bool    Serpent_InputControl_rawButton(const char *name);
bool    Serpent_InputControl_action(const char *name);
hz_f32  Serpent_InputControl_axis(const char *name);

/* ---- SerpentContext (ctx.<method>) ---- */
int32_t Serpent_Context_randomInt(int32_t lo, int32_t hi);
void    Serpent_Context_log(const char *msg);
void    Serpent_Context_warn(const char *msg);

/* ---- Time (used by the emitted waitSeconds state machine) ---- */
hz_f32 Serpent_Time_frameDtFixed(void);

#ifdef __cplusplus
}
#endif

#endif /* SERPENT_LOWSPEC_API_H */
