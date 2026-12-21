//
//  DeviceIntegrity.m
//  TuCop
//
//  App Attest. Used by src/deviceAttestation/native.ts.
//

#import <DeviceCheck/DeviceCheck.h>
#import <React/RCTBridgeModule.h>

@interface DeviceIntegrity : NSObject <RCTBridgeModule>
@end

@implementation DeviceIntegrity

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

static void RejectWithError(RCTPromiseRejectBlock reject, NSError *error)
{
  NSString *code = @"app_attest_failed";
  if ([error.domain isEqualToString:DCErrorDomain]) {
    if (error.code == DCErrorInvalidKey) {
      code = @"invalid_key";
    } else if (error.code == DCErrorServerUnavailable) {
      code = @"server_unavailable";
    }
  }
  reject(code, error.localizedDescription, error);
}

RCT_EXPORT_METHOD(isSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@(DCAppAttestService.sharedService.isSupported));
}

RCT_EXPORT_METHOD(generateKey:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [DCAppAttestService.sharedService
      generateKeyWithCompletionHandler:^(NSString *_Nullable keyId, NSError *_Nullable error) {
        if (error) {
          RejectWithError(reject, error);
        } else {
          resolve(keyId);
        }
      }];
}

RCT_EXPORT_METHOD(attestKey:(NSString *)keyId
                  clientDataHash:(NSString *)clientDataHash
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  NSData *hash = [[NSData alloc] initWithBase64EncodedString:clientDataHash options:0];
  if (hash.length != 32) {
    reject(@"bad_hash", @"clientDataHash must be 32 bytes in base64", nil);
    return;
  }
  [DCAppAttestService.sharedService
              attestKey:keyId
         clientDataHash:hash
      completionHandler:^(NSData *_Nullable attestation, NSError *_Nullable error) {
        if (error) {
          RejectWithError(reject, error);
        } else {
          resolve([attestation base64EncodedStringWithOptions:0]);
        }
      }];
}

RCT_EXPORT_METHOD(generateAssertion:(NSString *)keyId
                  clientDataHash:(NSString *)clientDataHash
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  NSData *hash = [[NSData alloc] initWithBase64EncodedString:clientDataHash options:0];
  if (hash.length != 32) {
    reject(@"bad_hash", @"clientDataHash must be 32 bytes in base64", nil);
    return;
  }
  [DCAppAttestService.sharedService
      generateAssertion:keyId
         clientDataHash:hash
      completionHandler:^(NSData *_Nullable assertion, NSError *_Nullable error) {
        if (error) {
          RejectWithError(reject, error);
        } else {
          resolve([assertion base64EncodedStringWithOptions:0]);
        }
      }];
}

@end
