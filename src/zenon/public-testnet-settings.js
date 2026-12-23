import {
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT, PUBLIC_TESTNET_EPOCHS, TESTNET_LIVE_ACKNOWLEDGEMENT,
} from './operator-trusted-testnet-profile.js';

/** The settings of `environment`. If they name no network, those of the current public testnet are added. */
export function publicTestnetSettings(environment) {
  if (environment.ZENON_CHAIN_PROFILE_NAME) return { ...environment };
  const { profileName, eventId, rpcEndpoint } = PUBLIC_TESTNET_EPOCHS.at(-1);
  return {
    ...environment,
    PAYMENT_MODE: 'zenon',
    ZENON_CHAIN_PROFILE_NAME: profileName,
    ZENON_DYNAMIC_PLASMA_EPOCH_EVENT_ID: eventId,
    ZENON_RPC_URL: rpcEndpoint,
    ZENON_OPERATOR_TRUST_ACK: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
    ZENON_DYNAMIC_PLASMA_WSS_ACK: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT,
    ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
  };
}
