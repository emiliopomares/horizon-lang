/*
 * hz_lowspec_rt.h - Horizon lowspec runtime support (freestanding C99, SDCC-friendly).
 *
 * hz_f32 is a 16.16 signed fixed-point number stored in an int32_t:
 *   range  [-32768.0, 32767.99998], resolution 1/65536 (~0.0000153).
 * All arithmetic uses 32-bit integers only (no 64-bit types, no FPU).
 * add/sub/mul/div/from_int saturate on overflow; division by zero saturates.
 * Comparisons can use the plain C operators (fixed-point order == integer order);
 * hz_f32_cmp is provided for completeness.
 * Included by the console runtime's "serpent_lowspec_api.h".
 */
#ifndef HZ_LOWSPEC_RT_H
#define HZ_LOWSPEC_RT_H

#include <stdint.h>

#if defined(HZ_LOWSPEC_RT_EXTERN) && !defined(HZ_LOWSPEC_RT_IMPLEMENTATION)
typedef int32_t hz_f32;
#define HZ_F32_ONE  65536L
#define HZ_F32_MAX  0x7FFFFFFFL
#define HZ_F32_MIN  (-0x7FFFFFFFL - 1L)
hz_f32 hz_f32_from_int(int32_t v);
int32_t hz_f32_to_int(hz_f32 a);
hz_f32 hz_f32_floor(hz_f32 a);
hz_f32 hz_f32_add(hz_f32 a, hz_f32 b);
hz_f32 hz_f32_sub(hz_f32 a, hz_f32 b);
hz_f32 hz_f32_neg(hz_f32 a);
hz_f32 hz_f32_mul(hz_f32 a, hz_f32 b);
hz_f32 hz_f32_div(hz_f32 a, hz_f32 b);
int8_t hz_f32_cmp(hz_f32 a, hz_f32 b);
int32_t hz_f32_frames(hz_f32 secs, hz_f32 dt);
#else

#ifndef HZ_LOWSPEC_INLINE
#ifdef HZ_LOWSPEC_RT_IMPLEMENTATION
#define HZ_LOWSPEC_INLINE
#else
#define HZ_LOWSPEC_INLINE static inline
#endif
#endif

typedef int32_t hz_f32;

#define HZ_F32_ONE  65536L
#define HZ_F32_MAX  0x7FFFFFFFL
#define HZ_F32_MIN  (-0x7FFFFFFFL - 1L)

/* |a| as an unsigned 32-bit magnitude. */
HZ_LOWSPEC_INLINE uint32_t hz_f32__mag(hz_f32 a)
{
    return (a < 0) ? ((uint32_t)0 - (uint32_t)a) : (uint32_t)a;
}

/* Applies sign to a magnitude, saturating to the representable range. */
HZ_LOWSPEC_INLINE hz_f32 hz_f32__apply_sign(uint32_t mag, uint8_t neg)
{
    if (neg) {
        if (mag > 0x80000000UL) return HZ_F32_MIN;
        return (hz_f32)((uint32_t)0 - mag);
    }
    if (mag > 0x7FFFFFFFUL) return HZ_F32_MAX;
    return (hz_f32)mag;
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_from_int(int32_t v)
{
    if (v > 32767L) return HZ_F32_MAX;
    if (v < -32768L) return HZ_F32_MIN;
    return (hz_f32)(v * HZ_F32_ONE);
}

/* Truncates toward zero (like a C float->int cast). */
HZ_LOWSPEC_INLINE int32_t hz_f32_to_int(hz_f32 a)
{
    uint32_t m = hz_f32__mag(a) >> 16;
    return (a < 0) ? -(int32_t)m : (int32_t)m;
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_floor(hz_f32 a)
{
    return (hz_f32)((uint32_t)a & 0xFFFF0000UL);
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_add(hz_f32 a, hz_f32 b)
{
    int32_t r = (int32_t)((uint32_t)a + (uint32_t)b);
    if (a >= 0 && b >= 0 && r < 0) return HZ_F32_MAX;
    if (a < 0 && b < 0 && r >= 0) return HZ_F32_MIN;
    return r;
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_sub(hz_f32 a, hz_f32 b)
{
    int32_t r = (int32_t)((uint32_t)a - (uint32_t)b);
    if (a >= 0 && b < 0 && r < 0) return HZ_F32_MAX;
    if (a < 0 && b >= 0 && r >= 0) return HZ_F32_MIN;
    return r;
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_neg(hz_f32 a)
{
    if (a == HZ_F32_MIN) return HZ_F32_MAX;
    return -a;
}

/* Truncating 16.16 multiply built from 16x16->32 partial products. */
HZ_LOWSPEC_INLINE hz_f32 hz_f32_mul(hz_f32 a, hz_f32 b)
{
    uint32_t ua = hz_f32__mag(a);
    uint32_t ub = hz_f32__mag(b);
    uint32_t ah = ua >> 16, al = ua & 0xFFFFUL;
    uint32_t bh = ub >> 16, bl = ub & 0xFFFFUL;
    uint32_t hh = ah * bh;
    uint32_t acc;
    uint8_t neg = (uint8_t)((a < 0) != (b < 0));

    if (hh > 0x7FFFUL) return neg ? HZ_F32_MIN : HZ_F32_MAX;
    acc = hh << 16;
    acc += ah * bl;
    if (acc > 0x7FFFFFFFUL) return neg ? HZ_F32_MIN : HZ_F32_MAX;
    acc += al * bh;
    if (acc > 0x7FFFFFFFUL) return neg ? HZ_F32_MIN : HZ_F32_MAX;
    acc += (al * bl) >> 16;
    return hz_f32__apply_sign(acc, neg);
}

/* 16.16 divide by restoring long division; no 64-bit intermediates. */
HZ_LOWSPEC_INLINE hz_f32 hz_f32_div(hz_f32 a, hz_f32 b)
{
    uint32_t ua = hz_f32__mag(a);
    uint32_t ub = hz_f32__mag(b);
    uint32_t q, r, frac = 0;
    uint8_t i;
    uint8_t neg = (uint8_t)((a < 0) != (b < 0));

    if (ub == 0) return neg ? HZ_F32_MIN : HZ_F32_MAX;
    q = ua / ub;
    r = ua % ub;
    if (q > 0x7FFFUL) return neg ? HZ_F32_MIN : HZ_F32_MAX;
    for (i = 0; i < 16; ++i) {
        r <<= 1;                    /* r < ub <= 2^31, so r<<1 fits in 32 bits */
        frac <<= 1;
        if (r >= ub) {
            r -= ub;
            frac |= 1;
        }
    }
    return hz_f32__apply_sign((q << 16) | frac, neg);
}

/* Returns -1, 0 or 1. */
HZ_LOWSPEC_INLINE int8_t hz_f32_cmp(hz_f32 a, hz_f32 b)
{
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

/* Number of whole frames (rounded up) needed to cover `secs` at frame time `dt`. */
HZ_LOWSPEC_INLINE int32_t hz_f32_frames(hz_f32 secs, hz_f32 dt)
{
    hz_f32 q;
    if (secs <= 0) return 0;
    if (dt <= 0) return 1;
    q = hz_f32_div(secs, dt);
    return (int32_t)(q >> 16) + (((q & 0xFFFFL) != 0L) ? 1L : 0L);
}

#endif /* HZ_LOWSPEC_RT_EXTERN */

#endif /* HZ_LOWSPEC_RT_H */
