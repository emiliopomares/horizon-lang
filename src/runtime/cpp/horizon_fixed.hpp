#pragma once

#include <cmath>
#include <cstdint>
#include <limits>
#include <ostream>
#include <type_traits>

namespace Horizon {

// Deterministic signed fixed-point value types with half-width fractional precision:
//   Fixed16 -> Q8.8   (int16_t): [-128.0, +127.99609375],           step 1/256
//   Fixed32 -> Q16.16 (int32_t): [-32768.0, +32767.99998474],       step 1/65536
//   Fixed64 -> Q32.32 (int64_t): [-2147483648.0, +2147483647.9999], step 1/4294967296
//
// Arithmetic saturates on overflow and division by zero, matching the lowspec C99
// runtime (`hz_lowspec_rt.h`) bit-for-bit so desktop/editor runs behave identically
// to 8/16-bit console targets.
template <typename Raw, int FracBits>
struct Fixed {
    using raw_type = Raw;
    using uraw_type = typename std::make_unsigned<Raw>::type;

    static constexpr int frac_bits = FracBits;
    static constexpr Raw kMin = std::numeric_limits<Raw>::min();
    static constexpr Raw kMax = std::numeric_limits<Raw>::max();
    static constexpr Raw kOne = static_cast<Raw>(Raw{1} << FracBits);
    static constexpr double kScale = static_cast<double>(uint64_t{1} << FracBits);

    Raw raw = 0;

    constexpr Fixed() noexcept = default;

    static constexpr Fixed fromRaw(Raw r) noexcept {
        Fixed f;
        f.raw = r;
        return f;
    }

    // Implicit construction from integer literals / values (saturating).
    template <typename T, typename std::enable_if<std::is_integral<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    constexpr Fixed(T v) noexcept : raw(fromIntRaw(static_cast<int64_t>(v))) {}

    // Implicit construction from floating-point literals / values (saturating, round-to-nearest).
    template <typename T, typename std::enable_if<std::is_floating_point<T>::value, int>::type = 0>
    constexpr Fixed(T v) noexcept : raw(fromDoubleRaw(static_cast<double>(v))) {}

    // Explicit conversion from another Fixed<Raw2, Frac2> width (saturating).
    template <typename Raw2, int Frac2, typename std::enable_if<!(std::is_same<Raw, Raw2>::value && FracBits == Frac2), int>::type = 0>
    explicit constexpr Fixed(Fixed<Raw2, Frac2> other) noexcept : raw(fromFixedRaw<Raw2, Frac2>(other.raw)) {}

    // Explicit conversions to native scalar types.
    explicit constexpr operator float() const noexcept { return static_cast<float>(static_cast<double>(raw) / kScale); }
    explicit constexpr operator double() const noexcept { return static_cast<double>(raw) / kScale; }
    explicit constexpr operator bool() const noexcept { return raw != 0; }

    template <typename T, typename std::enable_if<std::is_integral<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    explicit constexpr operator T() const noexcept {
        return static_cast<T>(toInt64());
    }

    constexpr int64_t toInt64() const noexcept {
        // Truncate toward zero (matches C float->int cast and hz_f32_to_int / hz_q8_to_int).
        const uraw_type mag = (raw < 0) ? static_cast<uraw_type>(uraw_type{0} - static_cast<uraw_type>(raw))
                                        : static_cast<uraw_type>(raw);
        const int64_t q = static_cast<int64_t>(mag >> FracBits);
        return (raw < 0) ? -q : q;
    }

    constexpr Fixed operator+() const noexcept { return *this; }
    constexpr Fixed operator-() const noexcept {
        return fromRaw(raw == kMin ? kMax : static_cast<Raw>(uraw_type{0} - static_cast<uraw_type>(raw)));
    }

    constexpr Fixed operator+(Fixed rhs) const noexcept {
        const Raw r = static_cast<Raw>(static_cast<uraw_type>(raw) + static_cast<uraw_type>(rhs.raw));
        if (raw >= 0 && rhs.raw >= 0 && r < 0) return fromRaw(kMax);
        if (raw < 0 && rhs.raw < 0 && r >= 0) return fromRaw(kMin);
        return fromRaw(r);
    }

    constexpr Fixed operator-(Fixed rhs) const noexcept {
        const Raw r = static_cast<Raw>(static_cast<uraw_type>(raw) - static_cast<uraw_type>(rhs.raw));
        if (raw >= 0 && rhs.raw < 0 && r < 0) return fromRaw(kMax);
        if (raw < 0 && rhs.raw >= 0 && r >= 0) return fromRaw(kMin);
        return fromRaw(r);
    }

    constexpr Fixed operator*(Fixed rhs) const noexcept {
        return fromRaw(mulRaw(raw, rhs.raw));
    }

    constexpr Fixed operator/(Fixed rhs) const noexcept {
        return fromRaw(divRaw(raw, rhs.raw));
    }

    constexpr Fixed& operator+=(Fixed rhs) noexcept { *this = *this + rhs; return *this; }
    constexpr Fixed& operator-=(Fixed rhs) noexcept { *this = *this - rhs; return *this; }
    constexpr Fixed& operator*=(Fixed rhs) noexcept { *this = *this * rhs; return *this; }
    constexpr Fixed& operator/=(Fixed rhs) noexcept { *this = *this / rhs; return *this; }

    constexpr bool operator==(Fixed rhs) const noexcept { return raw == rhs.raw; }
    constexpr bool operator!=(Fixed rhs) const noexcept { return raw != rhs.raw; }
    constexpr bool operator<(Fixed rhs)  const noexcept { return raw < rhs.raw; }
    constexpr bool operator<=(Fixed rhs) const noexcept { return raw <= rhs.raw; }
    constexpr bool operator>(Fixed rhs)  const noexcept { return raw > rhs.raw; }
    constexpr bool operator>=(Fixed rhs) const noexcept { return raw >= rhs.raw; }

    // Mixed Fixed op scalar / scalar op Fixed (converts scalar to Fixed transparently).
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator+(Fixed a, T b) noexcept { return a + Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator+(T a, Fixed b) noexcept { return Fixed(a) + b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator-(Fixed a, T b) noexcept { return a - Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator-(T a, Fixed b) noexcept { return Fixed(a) - b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator*(Fixed a, T b) noexcept { return a * Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator*(T a, Fixed b) noexcept { return Fixed(a) * b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator/(Fixed a, T b) noexcept { return a / Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr Fixed operator/(T a, Fixed b) noexcept { return Fixed(a) / b; }

    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator==(Fixed a, T b) noexcept { return a == Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator==(T a, Fixed b) noexcept { return Fixed(a) == b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator!=(Fixed a, T b) noexcept { return a != Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator!=(T a, Fixed b) noexcept { return Fixed(a) != b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator<(Fixed a, T b) noexcept { return a < Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator<(T a, Fixed b) noexcept { return Fixed(a) < b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator<=(Fixed a, T b) noexcept { return a <= Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator<=(T a, Fixed b) noexcept { return Fixed(a) <= b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator>(Fixed a, T b) noexcept { return a > Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator>(T a, Fixed b) noexcept { return Fixed(a) > b; }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator>=(Fixed a, T b) noexcept { return a >= Fixed(b); }
    template <typename T, typename std::enable_if<std::is_arithmetic<T>::value && !std::is_same<T, bool>::value, int>::type = 0>
    friend constexpr bool operator>=(T a, Fixed b) noexcept { return Fixed(a) >= b; }

    friend std::ostream& operator<<(std::ostream& os, Fixed f) {
        return os << static_cast<double>(f);
    }

private:
    static constexpr Raw fromIntRaw(int64_t v) noexcept {
        constexpr int64_t kMaxInt = (int64_t{1} << (static_cast<int>(sizeof(Raw) * 8) - 1 - FracBits)) - 1;
        constexpr int64_t kMinInt = -(int64_t{1} << (static_cast<int>(sizeof(Raw) * 8) - 1 - FracBits));
        if (v > kMaxInt) return kMax;
        if (v < kMinInt) return kMin;
        return static_cast<Raw>(static_cast<uraw_type>(v) << FracBits);
    }

    static constexpr Raw fromDoubleRaw(double v) noexcept {
        const double scaled = v * kScale;
        const double rounded = (scaled >= 0.0) ? (scaled + 0.5) : (scaled - 0.5);
        if (rounded >= static_cast<double>(kMax)) return kMax;
        if (rounded <= static_cast<double>(kMin)) return kMin;
        return static_cast<Raw>(rounded);
    }

    template <typename Raw2, int Frac2>
    static constexpr Raw fromFixedRaw(Raw2 r) noexcept {
        using uraw2_t = typename std::make_unsigned<Raw2>::type;
        const bool neg = r < 0;
        const uint64_t mag = neg ? static_cast<uint64_t>(static_cast<uraw2_t>(uraw2_t{0} - static_cast<uraw2_t>(r)))
                                 : static_cast<uint64_t>(static_cast<uraw2_t>(r));
        uint64_t res = 0;
        if constexpr (FracBits >= Frac2) {
            constexpr int shift = FracBits - Frac2;
            const uint64_t maxPre = (uint64_t{1} << (64 - shift)) - 1;
            if (shift >= 64 || mag > maxPre) return neg ? kMin : kMax;
            res = mag << shift;
        } else {
            res = mag >> (Frac2 - FracBits);
        }
        return applySign(res, neg);
    }

    static constexpr Raw applySign(uint64_t mag, bool neg) noexcept {
        constexpr uint64_t kMaxPos = static_cast<uint64_t>(kMax);
        constexpr uint64_t kMaxNeg = kMaxPos + 1ULL;
        if (neg) {
            if (mag >= kMaxNeg) return kMin;
            return static_cast<Raw>(uraw_type{0} - static_cast<uraw_type>(mag));
        }
        if (mag > kMaxPos) return kMax;
        return static_cast<Raw>(mag);
    }

    static constexpr uint64_t absRaw(Raw a) noexcept {
        if (a < 0) return static_cast<uint64_t>(static_cast<uraw_type>(uraw_type{0} - static_cast<uraw_type>(a)));
        return static_cast<uint64_t>(static_cast<uraw_type>(a));
    }

    static constexpr Raw mulRaw(Raw a, Raw b) noexcept {
        if (a == 0 || b == 0) return 0;
        const bool neg = (a < 0) != (b < 0);
        const uint64_t ua = absRaw(a);
        const uint64_t ub = absRaw(b);
        if constexpr (sizeof(Raw) <= 4) {
            const uint64_t prod = ua * ub;
            return applySign(prod >> FracBits, neg);
        } else {
#if defined(__SIZEOF_INT128__)
            const unsigned __int128 prod = static_cast<unsigned __int128>(ua) * static_cast<unsigned __int128>(ub);
            const unsigned __int128 shifted = prod >> FracBits;
            if (shifted > static_cast<unsigned __int128>(std::numeric_limits<uint64_t>::max())) {
                return neg ? kMin : kMax;
            }
            return applySign(static_cast<uint64_t>(shifted), neg);
#else
            // Portable 64x64->128 partial-product multiply for MSVC.
            const uint64_t ah = ua >> 32, al = ua & 0xFFFFFFFFULL;
            const uint64_t bh = ub >> 32, bl = ub & 0xFFFFFFFFULL;
            const uint64_t hh = ah * bh;
            if (hh >= 0x80000000ULL) return neg ? kMin : kMax;
            const uint64_t limit = neg ? 0x8000000000000000ULL : 0x7FFFFFFFFFFFFFFFULL;
            uint64_t acc = hh << 32;
            uint64_t t = ah * bl;
            if (t > limit - acc) return neg ? kMin : kMax;
            acc += t;
            t = al * bh;
            if (t > limit - acc) return neg ? kMin : kMax;
            acc += t;
            t = (al * bl) >> 32;
            if (t > limit - acc) return neg ? kMin : kMax;
            acc += t;
            return applySign(acc, neg);
#endif
        }
    }

    static constexpr Raw divRaw(Raw a, Raw b) noexcept {
        const bool neg = (a < 0) != (b < 0);
        if (b == 0) return neg ? kMin : kMax;
        if (a == 0) return 0;
        const uint64_t ua = absRaw(a);
        const uint64_t ub = absRaw(b);
        if constexpr (sizeof(Raw) <= 4) {
            const uint64_t q = (ua << FracBits) / ub;
            return applySign(q, neg);
        } else {
#if defined(__SIZEOF_INT128__)
            const unsigned __int128 num = static_cast<unsigned __int128>(ua) << FracBits;
            const unsigned __int128 q = num / static_cast<unsigned __int128>(ub);
            if (q > static_cast<unsigned __int128>(std::numeric_limits<uint64_t>::max())) {
                return neg ? kMin : kMax;
            }
            return applySign(static_cast<uint64_t>(q), neg);
#else
            const uint64_t q = ua / ub;
            uint64_t r = ua % ub;
            if (q > 0x7FFFFFFFULL) return neg ? kMin : kMax;
            uint64_t frac = 0;
            for (int i = 0; i < 32; ++i) {
                r <<= 1;
                frac <<= 1;
                if (r >= ub) {
                    r -= ub;
                    frac |= 1ULL;
                }
            }
            return applySign((q << 32) | frac, neg);
#endif
        }
    }
};

using Fixed16 = Fixed<int16_t, 8>;
using Fixed32 = Fixed<int32_t, 16>;
using Fixed64 = Fixed<int64_t, 32>;

} // namespace Horizon
