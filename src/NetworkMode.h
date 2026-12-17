#pragma once

#include <stdint.h>

namespace holo {
enum class NetworkState {
  ApStarting, ApWaitingClient, ApActive, ApShutdown, Offline
};

class NetworkMode {
 public:
  static constexpr uint32_t ApWindowMs = 30000;
  static constexpr uint32_t ApConfirmMs = 100;

  void set(NetworkState state, const char* reason) {
    state_ = state;
    reason_ = reason;
  }
  void apReady(uint32_t now) {
    apSince_ = now;
    set(NetworkState::ApWaitingClient, "AP_READY");
  }
  void beginShutdown(uint32_t now, const char* reason) {
    drainSince_ = now;
    set(NetworkState::ApShutdown, reason);
  }
  bool apCanStop(uint32_t now, int clients, bool lastClientLeft, bool idle) {
    if (clients != 0) {
      if (clients > 0) set(NetworkState::ApActive, "AP_CLIENT_PRESENT");
      else if (state_ == NetworkState::ApShutdown) apReady(now);
      return false;
    }
    if (lastClientLeft || state_ == NetworkState::ApActive) apReady(now);
    if (apRemaining(now)) return false;
    if (state_ != NetworkState::ApShutdown) {
      beginShutdown(now, "AP_IDLE_TIMEOUT");
    }
    return apDrainConfirmed(now, idle);
  }
  bool apDrainConfirmed(uint32_t now, bool idle) const {
    return state_ == NetworkState::ApShutdown && idle && now - drainSince_ >= ApConfirmMs;
  }
  uint32_t apRemaining(uint32_t now) const {
    if (state_ != NetworkState::ApWaitingClient) return 0;
    const uint32_t elapsed = now - apSince_;
    return elapsed < ApWindowMs ? ApWindowMs - elapsed : 0;
  }
  NetworkState state() const { return state_; }
  const char* reason() const { return reason_; }

 private:
  NetworkState state_ = NetworkState::ApStarting;
  const char* reason_ = "BOOT";
  uint32_t apSince_ = 0, drainSince_ = 0;
};
}
