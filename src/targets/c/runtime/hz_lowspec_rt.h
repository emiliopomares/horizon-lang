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
typedef int16_t hz_q8;
#define HZ_F32_ONE  65536L
#define HZ_F32_MAX  0x7FFFFFFFL
#define HZ_F32_MIN  (-0x7FFFFFFFL - 1L)
#define HZ_Q8_ONE   256
#define HZ_Q8_MAX   32767
#define HZ_Q8_MIN   (-32768)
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
hz_f32 hz_f32_abs(hz_f32 a);
hz_f32 hz_f32_sin(hz_f32 rad);
hz_f32 hz_f32_cos(hz_f32 rad);
hz_q8 hz_q8_from_int(int32_t v);
int16_t hz_q8_to_int(hz_q8 a);
hz_q8 hz_q8_from_f32(hz_f32 a);
hz_f32 hz_q8_to_f32(hz_q8 a);
hz_q8 hz_q8_add(hz_q8 a, hz_q8 b);
hz_q8 hz_q8_sub(hz_q8 a, hz_q8 b);
hz_q8 hz_q8_neg(hz_q8 a);
hz_q8 hz_q8_mul(hz_q8 a, hz_q8 b);
hz_q8 hz_q8_div(hz_q8 a, hz_q8 b);
uint8_t hz_streq(const char *a, const char *b);
#else

#ifndef HZ_LOWSPEC_INLINE
#ifdef HZ_LOWSPEC_RT_IMPLEMENTATION
#define HZ_LOWSPEC_INLINE
#else
#define HZ_LOWSPEC_INLINE static inline
#endif
#endif

typedef int32_t hz_f32;
typedef int16_t hz_q8;

#define HZ_F32_ONE  65536L
#define HZ_F32_MAX  0x7FFFFFFFL
#define HZ_F32_MIN  (-0x7FFFFFFFL - 1L)
#define HZ_Q8_ONE   256
#define HZ_Q8_MAX   32767
#define HZ_Q8_MIN   (-32768)

/* |a| as an unsigned 32-bit magnitude (no 32-bit ternary: 816-tcc truncates 32-bit ?: to 16-bit). */
HZ_LOWSPEC_INLINE uint32_t hz_f32__mag(hz_f32 a)
{
    if (a < 0) return (uint32_t)0 - (uint32_t)a;
    return (uint32_t)a;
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
    if (a < 0) return -(int32_t)m;
    return (int32_t)m;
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

#if defined(__SDCC) || defined(HZ_LOWSPEC_8BIT_MUL)
#ifdef HZ_SNES_HW_MUL
/* SNES 65816 hardware 8x8->16 unsigned multiplier ($4202 * $4203 -> $4216, 8 cycles, inline macro = zero jsr.l!). */
#define HZ_MUL8X8(a, b) \
    ((*(volatile uint8_t *)0x4202u) = (uint8_t)(a), \
     (*(volatile uint8_t *)0x4203u) = (uint8_t)(b), \
     (*(volatile uint16_t *)0x4216u))
#else
#define HZ_MUL8X8(a, b) ((uint16_t)((uint8_t)(a) * (uint8_t)(b)))
#endif

/* 16x16->32 unsigned multiply built from 8x8->16 partial products (avoids __mullong on SM83 and 16-bit mul truncation on 816-tcc). */
HZ_LOWSPEC_INLINE uint32_t hz_f32__mul16x16(uint16_t x, uint16_t y)
{
    uint8_t xh = (uint8_t)(x >> 8);
    uint8_t xl = (uint8_t)x;
    uint8_t yh = (uint8_t)(y >> 8);
    uint8_t yl = (uint8_t)y;
    uint16_t ll;
    uint16_t lh;
    uint16_t hl;
    uint16_t hh;
    uint16_t m;
    uint8_t carry;
    uint16_t lo;
    uint16_t hi;

    if (xh == 0u && yh == 0u) {
        return ((uint32_t)HZ_MUL8X8(xl, yl)) & 0xFFFFUL;
    }
    ll = HZ_MUL8X8(xl, yl);
    lh = yh ? HZ_MUL8X8(xl, yh) : 0u;
    hl = xh ? HZ_MUL8X8(xh, yl) : 0u;
    hh = (xh && yh) ? HZ_MUL8X8(xh, yh) : 0u;
    m = (uint16_t)(ll >> 8) + lh;
    carry = (uint8_t)(m < lh);
    m += hl;
    if (m < hl) carry++;
    lo = (uint16_t)(ll & 0x00FFu) | (uint16_t)(m << 8);
    hi = hh + (uint16_t)(m >> 8) + (uint16_t)((uint16_t)carry << 8);
    return ((uint32_t)hi << 16) | (((uint32_t)lo) & 0xFFFFUL);
}

/* Upper 16 bits of (x * y) using 8x8->16 partial products. */
HZ_LOWSPEC_INLINE uint16_t hz_f32__mul16x16_hi(uint16_t x, uint16_t y)
{
    uint8_t xh = (uint8_t)(x >> 8);
    uint8_t xl = (uint8_t)x;
    uint8_t yh = (uint8_t)(y >> 8);
    uint8_t yl = (uint8_t)y;
    uint16_t ll = HZ_MUL8X8(xl, yl);
    uint16_t lh = yh ? HZ_MUL8X8(xl, yh) : 0u;
    uint16_t hl = xh ? HZ_MUL8X8(xh, yl) : 0u;
    uint16_t hh = (xh && yh) ? HZ_MUL8X8(xh, yh) : 0u;
    uint16_t m = (uint16_t)(ll >> 8) + lh;
    uint8_t carry = (uint8_t)(m < lh);

    m += hl;
    if (m < hl) carry++;
    return hh + (uint16_t)(m >> 8) + (uint16_t)((uint16_t)carry << 8);
}

/* Truncating 16.16 multiply for SM83/SDCC via 16-bit partial products (zero int64_t / __mullong). */
HZ_LOWSPEC_INLINE hz_f32 hz_f32_mul(hz_f32 a, hz_f32 b)
{
    uint32_t ua;
    uint32_t ub;
    uint32_t acc = 0UL;
    uint32_t limit;
    uint16_t a_hi;
    uint16_t a_lo;
    uint16_t b_hi;
    uint16_t b_lo;
    uint8_t neg;

    if (a == 0 || b == 0) return 0;
    if (a == HZ_F32_ONE) return b;
    if (b == HZ_F32_ONE) return a;
    if (a == -HZ_F32_ONE) return hz_f32_neg(b);
    if (b == -HZ_F32_ONE) return hz_f32_neg(a);
    if (b == 1092L) return (hz_f32)((a >> 6) + (a >> 10) + (a >> 14));
    if (a == 1092L) return (hz_f32)((b >> 6) + (b >> 10) + (b >> 14));
    neg = (uint8_t)((a < 0) != (b < 0));
    if (neg) {
        limit = 0x80000000UL;
    } else {
        limit = 0x7FFFFFFFUL;
    }
    ua = hz_f32__mag(a);
    ub = hz_f32__mag(b);
    a_hi = (uint16_t)(ua >> 16);
    a_lo = (uint16_t)ua;
    b_hi = (uint16_t)(ub >> 16);
    b_lo = (uint16_t)ub;

    if (a_hi && b_hi) {
        uint32_t hh = hz_f32__mul16x16(a_hi, b_hi);
        if (hh >= 0x8000UL) {
            if (neg) return HZ_F32_MIN;
            return HZ_F32_MAX;
        }
        acc = hh << 16;
    }
    if (a_hi && b_lo) {
        uint32_t t = hz_f32__mul16x16(a_hi, b_lo);
        if (t > limit - acc) {
            if (neg) return HZ_F32_MIN;
            return HZ_F32_MAX;
        }
        acc += t;
    }
    if (a_lo && b_hi) {
        uint32_t t = hz_f32__mul16x16(a_lo, b_hi);
        if (t > limit - acc) {
            if (neg) return HZ_F32_MIN;
            return HZ_F32_MAX;
        }
        acc += t;
    }
    if (a_lo && b_lo) {
        uint32_t t = ((uint32_t)hz_f32__mul16x16_hi(a_lo, b_lo)) & 0xFFFFUL;
        if (t > limit - acc) {
            if (neg) return HZ_F32_MIN;
            return HZ_F32_MAX;
        }
        acc += t;
    }
    if (neg) return (hz_f32)((uint32_t)0 - acc);
    return (hz_f32)acc;
}
#elif defined(__m68k__)
/* Motorola 68000 fast Q16.16 multiply using native 16x16->32 MULU.W.
 * Casting operands to uint16_t ensures m68k-elf-gcc emits hardware MULU.W
 * instead of calling software __mulsi3 4 times per multiply. */
HZ_LOWSPEC_INLINE hz_f32 hz_f32_mul(hz_f32 a, hz_f32 b)
{
    uint32_t ua, ub, acc, t;
    uint16_t ah, al, bh, bl;
    uint8_t neg;

    if (a == 0 || b == 0) return 0;
    if (b == 65536L) return a;
    if (b == -65536L) return (hz_f32)(0L - (int32_t)a);
    if (a == 65536L) return b;
    if (a == -65536L) return (hz_f32)(0L - (int32_t)b);
    if (b == 1092L) return (hz_f32)((a >> 6) + (a >> 10) + (a >> 14));
    if (a == 1092L) return (hz_f32)((b >> 6) + (b >> 10) + (b >> 14));
    neg = (uint8_t)((a < 0) != (b < 0));
    ua = (a < 0) ? (uint32_t)(0 - (uint32_t)a) : (uint32_t)a;
    ub = (b < 0) ? (uint32_t)(0 - (uint32_t)b) : (uint32_t)b;
    ah = (uint16_t)(ua >> 16);
    al = (uint16_t)ua;
    bh = (uint16_t)(ub >> 16);
    bl = (uint16_t)ub;

    acc = 0UL;
    if (ah && bh) {
        t = (uint32_t)ah * (uint32_t)bh;
        if (t >= 0x8000UL) return neg ? HZ_F32_MIN : HZ_F32_MAX;
        acc = t << 16;
    }
    if (ah && bl) {
        acc += (uint32_t)ah * (uint32_t)bl;
    }
    if (al && bh) {
        acc += (uint32_t)al * (uint32_t)bh;
    }
    if (al && bl) {
        acc += ((uint32_t)al * (uint32_t)bl) >> 16;
    }
    if (acc >= 0x80000000UL) return neg ? HZ_F32_MIN : HZ_F32_MAX;
    return neg ? (hz_f32)(0UL - acc) : (hz_f32)acc;
}
#else
/* Truncating 16.16 multiply built from 16x16->32 partial products. */
HZ_LOWSPEC_INLINE hz_f32 hz_f32_mul(hz_f32 a, hz_f32 b)
{
    uint32_t ua = hz_f32__mag(a);
    uint32_t ub = hz_f32__mag(b);
    uint32_t ah = ua >> 16, al = ua & 0xFFFFUL;
    uint32_t bh = ub >> 16, bl = ub & 0xFFFFUL;
    uint32_t hh = ah * bh;
    uint32_t acc;
    uint32_t limit;
    uint32_t t;
    uint8_t neg = (uint8_t)((a < 0) != (b < 0));

    if (a == 0 || b == 0) return 0;
    if (neg) {
        limit = 0x80000000UL;
    } else {
        limit = 0x7FFFFFFFUL;
    }
    if (hh >= 0x8000UL) {
        if (neg) return HZ_F32_MIN;
        return HZ_F32_MAX;
    }
    acc = hh << 16;
    t = ah * bl;
    if (t > limit - acc) {
        if (neg) return HZ_F32_MIN;
        return HZ_F32_MAX;
    }
    acc += t;
    t = al * bh;
    if (t > limit - acc) {
        if (neg) return HZ_F32_MIN;
        return HZ_F32_MAX;
    }
    acc += t;
    t = (al * bl) >> 16;
    if (t > limit - acc) {
        if (neg) return HZ_F32_MIN;
        return HZ_F32_MAX;
    }
    acc += t;
    return hz_f32__apply_sign(acc, neg);
}
#endif

/* 16.16 divide by restoring long division; no 64-bit intermediates. */
HZ_LOWSPEC_INLINE hz_f32 hz_f32_div(hz_f32 a, hz_f32 b)
{
    uint32_t ua = hz_f32__mag(a);
    uint32_t ub = hz_f32__mag(b);
    uint32_t q, r, frac = 0;
    uint8_t i;
    uint8_t neg = (uint8_t)((a < 0) != (b < 0));

    if (ub == 0) {
        if (neg) return HZ_F32_MIN;
        return HZ_F32_MAX;
    }
    q = ua / ub;
    r = ua % ub;
    if (q > 0x7FFFUL) {
        if (neg) return HZ_F32_MIN;
        return HZ_F32_MAX;
    }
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
    if ((q & 0xFFFFL) != 0L) {
        return (int32_t)(q >> 16) + 1L;
    }
    return (int32_t)(q >> 16);
}

/* ============================================================================
 * hz_q8 — 8.8 signed fixed-point (Horizon `fixed16`), stored in int16_t.
 *   range [-128.0, 127.99609375], resolution 1/256 (0.00390625).
 *   100% 8/16-bit safe (no 32-bit ternaries, no '/' operator, SDCC & 816-tcc safe).
 * ============================================================================ */

HZ_LOWSPEC_INLINE uint16_t hz_q8__mag(hz_q8 a)
{
    if (a < 0) return (uint16_t)(0u - (uint16_t)a);
    return (uint16_t)a;
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_from_int(int32_t v)
{
    if (v > 127L) return HZ_Q8_MAX;
    if (v < -128L) return HZ_Q8_MIN;
    return (hz_q8)((int16_t)v << 8);
}

HZ_LOWSPEC_INLINE int16_t hz_q8_to_int(hz_q8 a)
{
    uint16_t m = (uint16_t)(hz_q8__mag(a) >> 8);
    if (a < 0) return (int16_t)(0 - (int16_t)m);
    return (int16_t)m;
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_from_f32(hz_f32 a)
{
    int32_t s;
    if (a < 0) {
        uint32_t m = ((uint32_t)0 - (uint32_t)a) >> 8;
        if (m >= 32768UL) return HZ_Q8_MIN;
        return (hz_q8)(0 - (int16_t)m);
    }
    s = (int32_t)((uint32_t)a >> 8);
    if (s > 32767L) return HZ_Q8_MAX;
    return (hz_q8)s;
}

HZ_LOWSPEC_INLINE hz_f32 hz_q8_to_f32(hz_q8 a)
{
    return ((hz_f32)a) << 8;
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_neg(hz_q8 a)
{
    if (a == HZ_Q8_MIN) return HZ_Q8_MAX;
    return (hz_q8)(0 - a);
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_add(hz_q8 a, hz_q8 b)
{
    int16_t r = (int16_t)((uint16_t)a + (uint16_t)b);
    if (a >= 0 && b >= 0 && r < 0) return HZ_Q8_MAX;
    if (a < 0 && b < 0 && r >= 0) return HZ_Q8_MIN;
    return r;
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_sub(hz_q8 a, hz_q8 b)
{
    int16_t r = (int16_t)((uint16_t)a - (uint16_t)b);
    if (a >= 0 && b < 0 && r < 0) return HZ_Q8_MAX;
    if (a < 0 && b >= 0 && r >= 0) return HZ_Q8_MIN;
    return r;
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_mul(hz_q8 a, hz_q8 b)
{
    uint16_t ua;
    uint16_t ub;
    uint32_t prod;
    uint32_t scaled;
    uint8_t neg;

    if (a == 0 || b == 0) return 0;
    if (a == HZ_Q8_ONE) return b;
    if (b == HZ_Q8_ONE) return a;
    if (a == -HZ_Q8_ONE) return hz_q8_neg(b);
    if (b == -HZ_Q8_ONE) return hz_q8_neg(a);

    neg = (uint8_t)((a < 0) != (b < 0));
    ua = hz_q8__mag(a);
    ub = hz_q8__mag(b);
#if defined(__SDCC) || defined(HZ_LOWSPEC_8BIT_MUL)
    prod = hz_f32__mul16x16(ua, ub);
#else
    prod = (uint32_t)ua * (uint32_t)ub;
#endif
    scaled = prod >> 8;
    if (neg) {
        if (scaled >= 32768UL) return HZ_Q8_MIN;
        return (hz_q8)(0 - (int16_t)scaled);
    }
    if (scaled > 32767UL) return HZ_Q8_MAX;
    return (hz_q8)scaled;
}

HZ_LOWSPEC_INLINE hz_q8 hz_q8_div(hz_q8 a, hz_q8 b)
{
    uint16_t ua;
    uint16_t ub;
    uint32_t rem = 0UL;
    uint32_t quot = 0UL;
    uint32_t num;
    uint8_t i;
    uint8_t neg;

    neg = (uint8_t)((a < 0) != (b < 0));
    if (b == 0) {
        if (neg) return HZ_Q8_MIN;
        return HZ_Q8_MAX;
    }
    if (a == 0) return 0;
    ua = hz_q8__mag(a);
    ub = hz_q8__mag(b);
    num = ((uint32_t)ua) << 8;

    /* 24-bit / 16-bit restoring binary division (zero '/' operator). */
    for (i = 0u; i < 24u; ++i) {
        rem = (rem << 1) | ((num >> 23) & 1UL);
        num <<= 1;
        quot <<= 1;
        if (rem >= (uint32_t)ub) {
            rem -= (uint32_t)ub;
            quot |= 1UL;
        }
    }
    if (neg) {
        if (quot >= 32768UL) return HZ_Q8_MIN;
        return (hz_q8)(0 - (int16_t)quot);
    }
    if (quot > 32767UL) return HZ_Q8_MAX;
    return (hz_q8)quot;
}

/* ============================================================================
 * Standard Math.abs / Math.sin / Math.cos in Q16.16 via 65-entry quarter-wave LUT.
 * Zero 32-bit multiplies, zero divisions, zero 32-bit ternaries (816-tcc & SDCC safe).
 * ============================================================================ */

HZ_LOWSPEC_INLINE hz_f32 hz_f32_abs(hz_f32 a)
{
    if (a < 0) return hz_f32_neg(a);
    return a;
}

/* 256-entry full-circle Q15 sine LUT (512 bytes in ROM).
 * Maps radians in Q16.16 -> Q16.16 in O(1) with zero loops for [0, 2*pi). */
static const int16_t hz_f32__sin256[256] = {
         0,    804,   1608,   2410,   3212,   4011,   4808,   5602,   6393,   7179,   7962,   8739,   9512,  10278,  11039,  11793,
     12539,  13279,  14010,  14732,  15446,  16151,  16846,  17530,  18204,  18868,  19519,  20159,  20787,  21403,  22005,  22594,
     23170,  23731,  24279,  24811,  25329,  25832,  26319,  26790,  27245,  27683,  28105,  28510,  28898,  29268,  29621,  29956,
     30273,  30571,  30852,  31113,  31356,  31580,  31785,  31971,  32137,  32285,  32412,  32521,  32609,  32678,  32728,  32757,
     32767,  32757,  32728,  32678,  32609,  32521,  32412,  32285,  32137,  31971,  31785,  31580,  31356,  31113,  30852,  30571,
     30273,  29956,  29621,  29268,  28898,  28510,  28105,  27683,  27245,  26790,  26319,  25832,  25329,  24811,  24279,  23731,
     23170,  22594,  22005,  21403,  20787,  20159,  19519,  18868,  18204,  17530,  16846,  16151,  15446,  14732,  14010,  13279,
     12539,  11793,  11039,  10278,   9512,   8739,   7962,   7179,   6393,   5602,   4808,   4011,   3212,   2410,   1608,    804,
         0,   -804,  -1608,  -2410,  -3212,  -4011,  -4808,  -5602,  -6393,  -7179,  -7962,  -8739,  -9512, -10278, -11039, -11793,
    -12539, -13279, -14010, -14732, -15446, -16151, -16846, -17530, -18204, -18868, -19519, -20159, -20787, -21403, -22005, -22594,
    -23170, -23731, -24279, -24811, -25329, -25832, -26319, -26790, -27245, -27683, -28105, -28510, -28898, -29268, -29621, -29956,
    -30273, -30571, -30852, -31113, -31356, -31580, -31785, -31971, -32137, -32285, -32412, -32521, -32609, -32678, -32728, -32757,
    -32767, -32757, -32728, -32678, -32609, -32521, -32412, -32285, -32137, -31971, -31785, -31580, -31356, -31113, -30852, -30571,
    -30273, -29956, -29621, -29268, -28898, -28510, -28105, -27683, -27245, -26790, -26319, -25832, -25329, -24811, -24279, -23731,
    -23170, -22594, -22005, -21403, -20787, -20159, -19519, -18868, -18204, -17530, -16846, -16151, -15446, -14732, -14010, -13279,
    -12539, -11793, -11039, -10278,  -9512,  -8739,  -7962,  -7179,  -6393,  -5602,  -4808,  -4011,  -3212,  -2410,  -1608,   -804
};

HZ_LOWSPEC_INLINE hz_f32 hz_f32__sin_nonneg(uint32_t mag)
{
    uint16_t q8;
    uint8_t idx;

    /* Fast path: angles already in [0, 2*pi) skip range reduction completely. */
    if (mag >= 411775UL) {
        if (mag >= 823550UL) {
            uint32_t step2pi = 411775UL << 12;
            uint8_t s;
            for (s = 0u; s < 13u; ++s) {
                if (mag >= step2pi) mag -= step2pi;
                step2pi >>= 1;
            }
        }
        while (mag >= 411775UL) mag -= 411775UL;
    }

    /* Convert Q16.16 radians in [0, 2*pi) -> 0..255 LUT index:
     *   idx = floor((mag >> 8) * 163 / 1024), since 256 / 411775 ~= 163 / 262144. */
    q8 = (uint16_t)(mag >> 8);
#if defined(HZ_SNES_HW_MUL)
    {
        uint16_t lo = HZ_MUL8X8((uint8_t)q8, 163u);
        uint16_t hi = HZ_MUL8X8((uint8_t)(q8 >> 8), 163u);
        idx = (uint8_t)(((hi << 6) + (lo >> 2)) >> 8);
    }
#else
    idx = (uint8_t)((((uint32_t)q8) * 163UL) >> 10);
#endif
    return ((int32_t)hz_f32__sin256[idx]) << 1;
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_sin(hz_f32 rad)
{
    uint32_t mag = hz_f32__mag(rad);
    hz_f32 res = hz_f32__sin_nonneg(mag);
    if (rad < 0) return -res;
    return res;
}

HZ_LOWSPEC_INLINE hz_f32 hz_f32_cos(hz_f32 rad)
{
    uint32_t mag = hz_f32__mag(rad);
    return hz_f32__sin_nonneg(mag + 102944UL);
}

HZ_LOWSPEC_INLINE uint8_t hz_streq(const char *a, const char *b)
{
    if (a == b) return 1u;
    if (!a || !b) return 0u;
    while (*a && (*a == *b)) { a++; b++; }
    return (uint8_t)(*a == *b);
}

#endif /* HZ_LOWSPEC_RT_EXTERN */

#endif /* HZ_LOWSPEC_RT_H */
