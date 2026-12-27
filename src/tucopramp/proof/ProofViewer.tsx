import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { WebView, WebViewMessageEvent } from 'react-native-webview'
import { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Times from 'src/icons/navigation/Times'
import { useAppLocked } from 'src/pincode/appLockContext'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { ProofKind } from 'src/tucopramp/api'
import { PdfViewerMessage, pdfViewerHtml } from 'src/tucopramp/proof/pdfViewerHtml'
import { ProofFile, useProofFile } from 'src/tucopramp/proof/useProofFile'

interface Props {
  orderId: string
  kind: ProofKind
  visible: boolean
  onClose: () => void
}

// The page is built from a string and loads nothing else, so any navigation
// (a link inside the PDF, a redirect) is refused.
export function allowPdfViewerLoad(request: ShouldStartLoadRequest): boolean {
  return request.url === 'about:blank'
}

function PdfView({ base64, onFailed }: { base64: string; onFailed: () => void }) {
  const [rendered, setRendered] = useState(false)
  const html = useMemo(() => pdfViewerHtml(base64), [base64])

  const onMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data as PdfViewerMessage
    if (message === 'rendered' || message === 'done') setRendered(true)
    if (message === 'error') onFailed()
  }

  return (
    <View style={styles.fill}>
      <WebView
        style={styles.fill}
        source={{ html, baseUrl: 'about:blank' }}
        originWhitelist={['about:blank']}
        onShouldStartLoadWithRequest={allowPdfViewerLoad}
        onMessage={onMessage}
        onError={onFailed}
        javaScriptEnabled
        domStorageEnabled={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        mixedContentMode="never"
        cacheEnabled={false}
        incognito
        testID="ProofViewer/Pdf"
      />
      {!rendered && (
        <View style={styles.overlay}>
          <ActivityIndicator color={Colors.primary} />
        </View>
      )}
    </View>
  )
}

function FileView({ file, onFailed }: { file: ProofFile; onFailed: () => void }) {
  if (file.kind === 'pdf') return <PdfView base64={file.base64} onFailed={onFailed} />
  return (
    <Image
      source={{ uri: `data:${file.contentType};base64,${file.base64}` }}
      style={styles.fill}
      resizeMode="contain"
      onError={onFailed}
      testID="ProofViewer/Image"
    />
  )
}

function Message({ text, onRetry, testID }: { text: string; onRetry: () => void; testID: string }) {
  const { t } = useTranslation()
  return (
    <View style={styles.centered} testID={testID}>
      <Text style={styles.message}>{text}</Text>
      <Button
        text={t('proofViewer.retry')}
        onPress={onRetry}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.MEDIUM}
        testID="ProofViewer/Retry"
      />
    </View>
  )
}

export default function ProofViewer({ orderId, kind, visible, onClose }: Props) {
  const locked = useAppLocked()
  const { t } = useTranslation()
  const proof = useProofFile(orderId, kind, visible)
  const [renderFailed, setRenderFailed] = useState(false)

  useEffect(() => {
    setRenderFailed(false)
  }, [proof.status, visible])

  const retry = () => {
    setRenderFailed(false)
    proof.retry()
  }

  let body: React.ReactNode
  if (proof.status === 'loading') {
    body = (
      <View style={styles.centered} testID="ProofViewer/Loading">
        <ActivityIndicator color={Colors.primary} />
        <Text style={styles.message}>{t('proofViewer.loading')}</Text>
      </View>
    )
  } else if (proof.status === 'missing') {
    body = <Message text={t('proofViewer.missing')} onRetry={retry} testID="ProofViewer/Missing" />
  } else if (proof.status === 'error' || renderFailed) {
    body = <Message text={t('proofViewer.error')} onRetry={retry} testID="ProofViewer/Error" />
  } else {
    body = <FileView file={proof.file} onFailed={() => setRenderFailed(true)} />
  }

  return (
    <Modal visible={visible && !locked} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="ProofViewer">
        <View style={styles.header}>
          <Text style={styles.title}>{t('proofViewer.title')}</Text>
          <TouchableOpacity
            onPress={onClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={t('proofViewer.close')}
            testID="ProofViewer/Close"
          >
            <Times />
          </TouchableOpacity>
        </View>
        <View style={styles.fill}>{body}</View>
      </SafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.white },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Regular16,
  },
  title: { ...typeScale.titleSmall, color: Colors.black },
  fill: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Regular16,
    paddingHorizontal: Spacing.Regular16,
  },
  message: { ...typeScale.bodyMedium, color: Colors.black, textAlign: 'center' },
})
