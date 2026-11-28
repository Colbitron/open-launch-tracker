// The SigV4 signer against AWS's own published examples, with the Web
// Crypto hashes convex/cloudflareTarget.ts gives it. Node's Web Crypto
// stands in for Convex's runtime's, the same API.
import { describe, expect, test } from "vitest";
import { webCryptoHashes } from "../convex/cloudflareTarget";
import { hex, signingKey, signRequest } from "../src/cloudflare";

const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

describe("SigV4", () => {
  // AWS's "Deriving the signing key" example (AWS General Reference,
  // "Examples of how to derive a signing key for Signature Version 4",
  // https://docs.aws.amazon.com/general/latest/gr/signature-v4-examples.html):
  // secret wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY, 20120215, us-east-1,
  // iam, giving kSigning f4780e2d…b404d.
  test("derives AWS's example signing key", async () => {
    const key = await signingKey(
      {
        accessKeyId: "",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
        region: "us-east-1",
        service: "iam",
      },
      "20120215",
      webCryptoHashes,
    );
    expect(hex(key)).toBe(
      "f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d",
    );
  });

  // "get-vanilla" from AWS's Signature Version 4 test suite
  // (aws-sig-v4-test-suite, linked from the AWS General Reference's
  // "Signature Version 4 test suite" page): credentials AKIDEXAMPLE /
  // wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY, us-east-1, service
  // "service", 20150830T123600Z, `GET /` to example.amazonaws.com.
  test("signs the test suite's get-vanilla request", async () => {
    const signed = await signRequest(
      {
        method: "GET",
        encodedPath: "/",
        headers: {
          Host: "example.amazonaws.com",
          "X-Amz-Date": "20150830T123600Z",
        },
        payloadSha256Hex: EMPTY_SHA256,
      },
      {
        accessKeyId: "AKIDEXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
        region: "us-east-1",
        service: "service",
      },
      webCryptoHashes,
    );
    expect(signed.canonicalRequest).toBe(
      [
        "GET",
        "/",
        "",
        "host:example.amazonaws.com",
        "x-amz-date:20150830T123600Z",
        "",
        "host;x-amz-date",
        EMPTY_SHA256,
      ].join("\n"),
    );
    expect(signed.stringToSign.split("\n").at(-1)).toBe(
      "bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63",
    );
    await expect(
      signRequest(
        {
          method: "GET",
          encodedPath: "/",
          headers: { Host: "example.amazonaws.com" },
          payloadSha256Hex: EMPTY_SHA256,
        },
        {
          accessKeyId: "AKIDEXAMPLE",
          secretAccessKey: "x",
          region: "us-east-1",
          service: "service",
        },
        webCryptoHashes,
      ),
    ).rejects.toThrow("x-amz-date");
    expect(signed.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  // The "PUT Object" example in the Amazon S3 API Reference, "Signature
  // Calculations for the Authorization Header: Transferring Payload in a
  // Single Chunk"
  // (https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html):
  // AKIAIOSFODNN7EXAMPLE, 20130524T000000Z, key `test$file.text` in
  // examplebucket, body "Welcome to Amazon S3.".
  test("signs the S3 reference's PUT Object example", async () => {
    const payload = await webCryptoHashes.sha256Hex("Welcome to Amazon S3.");
    expect(payload).toBe(
      "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
    );
    const signed = await signRequest(
      {
        method: "PUT",
        encodedPath: "/test%24file.text",
        headers: {
          Host: "examplebucket.s3.amazonaws.com",
          Date: "Fri, 24 May 2013 00:00:00 GMT",
          "x-amz-date": "20130524T000000Z",
          "x-amz-storage-class": "REDUCED_REDUNDANCY",
          "x-amz-content-sha256": payload,
        },
        payloadSha256Hex: payload,
      },
      {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        region: "us-east-1",
        service: "s3",
      },
      webCryptoHashes,
    );
    expect(signed.signature).toBe(
      "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
    );
  });
});
