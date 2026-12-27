//! Properties of the Owner's session (FER-0013) over random orders of use.

#[cfg(test)]
mod owner_session_properties {
    use counterpoint::{
        LockdownState, OWNER_SESSION_IDLE_SECS, OWNER_SESSION_SECS, OwnerSession, UnixSeconds,
        last_seen_due, owner_session_alive,
    };
    use proptest::prelude::*;

    const T: u64 = 1_800_000_000;

    fn t(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    proptest! {
        #[test]
        fn no_order_of_requests_lengthens_a_session_past_its_life_or_an_unused_hour(
            waits in prop::collection::vec(0u64..5000, 1..60),
        ) {
            let mut s = OwnerSession { created_at: t(T), last_seen: t(T), mark: 0 };
            let (mut now, mut last_use, mut ended) = (T, T, false);
            for wait in waits {
                now += wait;
                let alive = owner_session_alive(&s, t(now), &LockdownState::Never);
                if now >= T + OWNER_SESSION_SECS || now - last_use >= OWNER_SESSION_IDLE_SECS {
                    prop_assert!(!alive);
                }
                prop_assert!(!(ended && alive), "revived");
                ended |= !alive;
                if alive {
                    last_use = now;
                    if last_seen_due(s.last_seen, t(now)) {
                        prop_assert!(now > s.last_seen.get());
                        s.last_seen = t(now);
                    }
                }
            }
        }
    }
}
