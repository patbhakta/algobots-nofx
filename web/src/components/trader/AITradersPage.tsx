import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import useSWR from 'swr'
import { api } from '../../lib/api'
import { ROUTES } from '../../router/paths'
import type {
  TraderInfo,
  AIModel,
  Exchange,
  ExchangeAccountState,
} from '../../types'
import { useLanguage } from '../../contexts/LanguageContext'
import { t } from '../../i18n/translations'
import { useAuth } from '../../contexts/AuthContext'
import { ExchangeConfigModal } from './ExchangeConfigModal'
import { ModelConfigModal } from './ModelConfigModal'
import { ConfigStatusGrid } from './ConfigStatusGrid'
import { ArrowUpRight, Cable, RefreshCw, Settings2 } from 'lucide-react'
import './ConfigPage.css'
import { confirmToast } from '../../lib/notify'
import { toast } from 'sonner'

export function AITradersPage() {
  const { language } = useLanguage()
  const { user, token } = useAuth()
  const navigate = useNavigate()
  const [configsLoading, setConfigsLoading] = useState(true)
  const [configError, setConfigError] = useState('')
  const [showModelModal, setShowModelModal] = useState(false)
  const [showExchangeModal, setShowExchangeModal] = useState(false)
  const [editingModel, setEditingModel] = useState<string | null>(null)
  const [editingExchange, setEditingExchange] = useState<string | null>(null)
  const [initialModelId, setInitialModelId] = useState<string | null>(null)
  const [initialExchangeType, setInitialExchangeType] = useState<string | null>(
    null
  )
  const [allModels, setAllModels] = useState<AIModel[]>([])
  const [allExchanges, setAllExchanges] = useState<Exchange[]>([])
  const [exchangeAccountStates, setExchangeAccountStates] = useState<
    Record<string, ExchangeAccountState>
  >({})
  const [isExchangeAccountStatesLoading, setIsExchangeAccountStatesLoading] =
    useState(false)
  const [accountStateError, setAccountStateError] = useState('')
  const [supportedModels, setSupportedModels] = useState<AIModel[]>([])
  const [visibleExchangeAddresses, setVisibleExchangeAddresses] = useState<
    Set<string>
  >(new Set())
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const refreshAccountStates = async () => {
    setIsExchangeAccountStatesLoading(true)
    setAccountStateError('')
    try {
      const response = await api.getExchangeAccountState()
      setExchangeAccountStates(response.states || {})
    } catch {
      setExchangeAccountStates({})
      setAccountStateError(
        'Account verification could not finish. Your connection is saved. Retry the check below.'
      )
    } finally {
      setIsExchangeAccountStatesLoading(false)
    }
  }

  const loadConfigs = async () => {
    setConfigsLoading(true)
    setConfigError('')
    if (!user || !token) {
      const models = await api.getSupportedModels()
      setSupportedModels(models)
      setConfigsLoading(false)
      return
    }

    setIsExchangeAccountStatesLoading(true)
    try {
      const [modelConfigs, exchangeConfigs, models] = await Promise.all([
        api.getModelConfigs(),
        api.getExchangeConfigs(),
        api.getSupportedModels(),
        refreshAccountStates(),
      ])
      setAllModels(modelConfigs)
      setAllExchanges(exchangeConfigs)
      setSupportedModels(models)
    } catch (error) {
      setConfigError(
        'Connections could not be loaded. Saved credentials have not been changed.'
      )
      throw error
    } finally {
      setConfigsLoading(false)
      setIsExchangeAccountStatesLoading(false)
    }
  }

  // Toggle wallet address visibility for an exchange
  const toggleExchangeAddressVisibility = (exchangeId: string) => {
    setVisibleExchangeAddresses((prev) => {
      const next = new Set(prev)
      if (next.has(exchangeId)) {
        next.delete(exchangeId)
      } else {
        next.add(exchangeId)
      }
      return next
    })
  }

  // Copy wallet address to clipboard
  const handleCopyAddress = async (id: string, address: string) => {
    try {
      await navigator.clipboard.writeText(address)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 2000)
    } catch (err) {
      console.error('Failed to copy address:', err)
    }
  }

  const { data: traders, mutate: mutateTraders } = useSWR<TraderInfo[]>(
    user && token ? 'traders' : null,
    api.getTraders,
    {
      refreshInterval: 5000,
    }
  )

  useEffect(() => {
    void loadConfigs().catch(() => {})
  }, [user, token])

  const configuredModels =
    allModels?.filter((m) => {
      return (
        m.enabled ||
        m.has_api_key ||
        (m.customApiUrl && m.customApiUrl.trim() !== '')
      )
    }) || []

  const configuredExchanges =
    allExchanges?.filter((e) => {
      if (e.id === 'aster') {
        return e.asterUser && e.asterUser.trim() !== ''
      }
      if (e.id === 'hyperliquid') {
        return e.hyperliquidWalletAddr && e.hyperliquidWalletAddr.trim() !== ''
      }
      return (
        e.enabled ||
        e.has_api_key ||
        e.has_hyperliquid_secret ||
        e.has_aster_private_key ||
        e.has_lighter_private_key ||
        e.has_lighter_api_key_private_key
      )
    }) || []

  const getModelUsageInfo = (modelId: string) => {
    const usingTraders = traders?.filter((tr) => tr.ai_model === modelId) || []
    const runningCount = usingTraders.filter((tr) => tr.is_running).length
    const totalCount = usingTraders.length
    return { runningCount, totalCount, usingTraders }
  }

  const getExchangeUsageInfo = (exchangeId: string) => {
    const usingTraders =
      traders?.filter((tr) => tr.exchange_id === exchangeId) || []
    const runningCount = usingTraders.filter((tr) => tr.is_running).length
    const totalCount = usingTraders.length
    return { runningCount, totalCount, usingTraders }
  }

  const isModelUsedByAnyTrader = (modelId: string) => {
    return traders?.some((tr) => tr.ai_model === modelId) || false
  }

  const isExchangeUsedByAnyTrader = (exchangeId: string) => {
    return traders?.some((tr) => tr.exchange_id === exchangeId) || false
  }

  const getTradersUsingModel = (modelId: string) => {
    return traders?.filter((tr) => tr.ai_model === modelId) || []
  }

  const getTradersUsingExchange = (exchangeId: string) => {
    return traders?.filter((tr) => tr.exchange_id === exchangeId) || []
  }

  const handleModelClick = (modelId: string) => {
    setInitialModelId(null)
    setEditingModel(modelId)
    setShowModelModal(true)
  }

  const handleExchangeClick = (exchangeId: string) => {
    setInitialExchangeType(null)
    setEditingExchange(exchangeId)
    setShowExchangeModal(true)
  }

  const handleDeleteConfig = async <T extends { id: string }>(config: {
    id: string
    type: 'model' | 'exchange'
    checkInUse: (id: string) => boolean
    getUsingTraders: (id: string) => any[]
    cannotDeleteKey: string
    confirmDeleteKey: string
    allItems: T[] | undefined
    clearFields: (item: T) => T
    buildRequest: (items: T[]) => any
    updateApi: (request: any) => Promise<void>
    refreshApi: () => Promise<T[]>
    setItems: (items: T[]) => void
    closeModal: () => void
    errorKey: string
  }) => {
    if (config.checkInUse(config.id)) {
      const usingTraders = config.getUsingTraders(config.id)
      const traderNames = usingTraders.map((tr) => tr.trader_name).join(', ')
      toast.error(
        `${t(config.cannotDeleteKey, language)} · ${t('tradersUsing', language)}: ${traderNames} · ${t('pleaseDeleteTradersFirst', language)}`
      )
      return
    }

    {
      const ok = await confirmToast(t(config.confirmDeleteKey, language))
      if (!ok) return
    }

    try {
      const updatedItems =
        config.allItems?.map((item) =>
          item.id === config.id ? config.clearFields(item) : item
        ) || []

      const request = config.buildRequest(updatedItems)
      await config.updateApi(request)
      toast.success(t('aiTradersToast.configUpdated', language))

      const refreshedItems = await config.refreshApi()
      config.setItems(refreshedItems)

      config.closeModal()
    } catch (error) {
      console.error(`Failed to delete ${config.type} config:`, error)
      toast.error(t(config.errorKey, language))
    }
  }

  const handleDeleteModelConfig = async (modelId: string) => {
    await handleDeleteConfig({
      id: modelId,
      type: 'model',
      checkInUse: isModelUsedByAnyTrader,
      getUsingTraders: getTradersUsingModel,
      cannotDeleteKey: 'cannotDeleteModelInUse',
      confirmDeleteKey: 'confirmDeleteModel',
      allItems: allModels,
      clearFields: (m) => ({
        ...m,
        apiKey: '',
        customApiUrl: '',
        customModelName: '',
        enabled: false,
      }),
      buildRequest: (models) => ({
        models: Object.fromEntries(
          models.map((model) => [
            model.provider,
            {
              enabled: model.enabled,
              api_key: model.apiKey || '',
              custom_api_url: model.customApiUrl || '',
              custom_model_name: model.customModelName || '',
            },
          ])
        ),
      }),
      updateApi: api.updateModelConfigs,
      refreshApi: api.getModelConfigs,
      setItems: (items) => {
        setAllModels([...items])
      },
      closeModal: () => {
        setShowModelModal(false)
        setEditingModel(null)
      },
      errorKey: 'deleteConfigFailed',
    })
  }

  const handleSaveModelConfig = async (
    modelId: string,
    apiKey: string,
    customApiUrl?: string,
    customModelName?: string
  ) => {
    try {
      const existingModel = allModels?.find((m) => m.id === modelId)
      let updatedModels

      const modelToUpdate =
        existingModel || supportedModels?.find((m) => m.id === modelId)
      if (!modelToUpdate) {
        toast.error(t('modelNotExist', language))
        return
      }

      if (existingModel) {
        updatedModels =
          allModels?.map((m) =>
            m.id === modelId
              ? {
                  ...m,
                  apiKey,
                  customApiUrl: customApiUrl || '',
                  customModelName: customModelName || '',
                  enabled: true,
                }
              : m
          ) || []
      } else {
        const newModel = {
          ...modelToUpdate,
          apiKey,
          customApiUrl: customApiUrl || '',
          customModelName: customModelName || '',
          enabled: true,
        }
        updatedModels = [...(allModels || []), newModel]
      }

      const request = {
        models: Object.fromEntries(
          updatedModels.map((model) => [
            model.provider,
            {
              enabled: model.enabled,
              api_key: model.apiKey || '',
              custom_api_url: model.customApiUrl || '',
              custom_model_name: model.customModelName || '',
            },
          ])
        ),
      }

      await api.updateModelConfigs(request)
      toast.success(t('aiTradersToast.modelConfigUpdated', language))

      const refreshedModels = await api.getModelConfigs()
      setAllModels(refreshedModels)

      setShowModelModal(false)
      setEditingModel(null)
    } catch (error) {
      toast.error(t('saveConfigFailed', language))
      throw new Error(
        'Could not save the AI connection. Your wallet backup remains valid.'
      )
    }
  }

  const handleDeleteExchangeConfig = async (exchangeId: string) => {
    if (isExchangeUsedByAnyTrader(exchangeId)) {
      const tradersUsing = getTradersUsingExchange(exchangeId)
      toast.error(
        `${t('cannotDeleteExchangeInUse', language)}: ${tradersUsing.join(', ')}`
      )
      return
    }

    const ok = await confirmToast(t('confirmDeleteExchange', language))
    if (!ok) return

    try {
      await api.deleteExchange(exchangeId)
      toast.success(t('aiTradersToast.exchangeDeleted', language))

      const refreshedExchanges = await api.getExchangeConfigs()
      setAllExchanges(refreshedExchanges)

      setShowExchangeModal(false)
      setEditingExchange(null)
    } catch (error) {
      console.error('Failed to delete exchange config:', error)
      toast.error(t('deleteExchangeConfigFailed', language))
    }
  }

  const handleSaveExchangeConfig = async (
    exchangeId: string | null,
    exchangeType: string,
    accountName: string,
    apiKey: string,
    secretKey?: string,
    passphrase?: string,
    testnet?: boolean,
    hyperliquidWalletAddr?: string,
    asterUser?: string,
    asterSigner?: string,
    asterPrivateKey?: string,
    lighterWalletAddr?: string,
    lighterPrivateKey?: string,
    lighterApiKeyPrivateKey?: string,
    lighterApiKeyIndex?: number
  ) => {
    try {
      if (exchangeId) {
        const existingExchange = allExchanges?.find((e) => e.id === exchangeId)
        if (!existingExchange) {
          toast.error(t('exchangeNotExist', language))
          return
        }

        const request = {
          exchanges: {
            [exchangeId]: {
              enabled: true,
              api_key: apiKey || '',
              secret_key: secretKey || '',
              passphrase: passphrase || '',
              testnet: testnet || false,
              hyperliquid_wallet_addr: hyperliquidWalletAddr || '',
              hyperliquid_unified_account: exchangeType === 'hyperliquid',
              aster_user: asterUser || '',
              aster_signer: asterSigner || '',
              aster_private_key: asterPrivateKey || '',
              lighter_wallet_addr: lighterWalletAddr || '',
              lighter_private_key: lighterPrivateKey || '',
              lighter_api_key_private_key: lighterApiKeyPrivateKey || '',
              lighter_api_key_index: lighterApiKeyIndex || 0,
            },
          },
        }

        await api.updateExchangeConfigsEncrypted(request)
        toast.success(t('aiTradersToast.exchangeConfigUpdated', language))
      } else {
        const createRequest = {
          exchange_type: exchangeType,
          account_name: accountName,
          enabled: true,
          api_key: apiKey || '',
          secret_key: secretKey || '',
          passphrase: passphrase || '',
          testnet: testnet || false,
          hyperliquid_wallet_addr: hyperliquidWalletAddr || '',
          hyperliquid_unified_account: exchangeType === 'hyperliquid',
          aster_user: asterUser || '',
          aster_signer: asterSigner || '',
          aster_private_key: asterPrivateKey || '',
          lighter_wallet_addr: lighterWalletAddr || '',
          lighter_private_key: lighterPrivateKey || '',
          lighter_api_key_private_key: lighterApiKeyPrivateKey || '',
          lighter_api_key_index: lighterApiKeyIndex || 0,
        }

        await api.createExchangeEncrypted(createRequest)
        toast.success(t('aiTradersToast.exchangeCreated', language))
      }

      const refreshedExchanges = await api.getExchangeConfigs()
      setAllExchanges(refreshedExchanges)

      setShowExchangeModal(false)
      setEditingExchange(null)
      await refreshAccountStates()
    } catch (error) {
      console.error('Failed to save exchange config:', error)
      toast.error(t('saveConfigFailed', language))
    }
  }

  const handleAddModel = () => {
    setInitialModelId(null)
    setEditingModel(null)
    setShowModelModal(true)
  }

  const handleAddExchange = () => {
    setInitialExchangeType(null)
    setEditingExchange(null)
    setShowExchangeModal(true)
  }

  const refreshConfigs = async () => {
    await Promise.all([loadConfigs(), mutateTraders()])
  }

  return (
    <div className="config-page">
      <header className="config-page-heading">
        <div>
          <span className="config-eyebrow">YOUR WORKSPACE</span>
          <h1>Configuration</h1>
          <p>Connect your AI. Link your accounts. Choose how you trade.</p>
        </div>
        <button
          className="config-primary"
          onClick={() => navigate(ROUTES.planning)}
        >
          Go to AI <ArrowUpRight size={15} />
        </button>
      </header>
      <div className="config-layout">
        <aside className="config-sidebar">
          <span className="config-nav-label">SETUP</span>
          <button aria-current="page">
            <Cable size={17} />
            <span>
              Connections<small>AI & trading accounts</small>
            </span>
          </button>
          <span className="config-nav-label">PREFERENCES</span>
          <button onClick={() => navigate(ROUTES.settings)}>
            <Settings2 size={17} />
            <span>
              Account settings<small>Profile & security</small>
            </span>
          </button>
          <div className="config-sidebar-note">
            <strong>You’re in control.</strong>
            <p>AI requires approval for each trade.</p>
          </div>
        </aside>
        <div className="config-main">
          <div className="config-content-heading">
            <div>
              <h2>Your connections</h2>
              <p>Manage the services you use across AlgoBots.</p>
            </div>
            <button
              className="config-refresh"
              disabled={configsLoading}
              onClick={() => {
                void refreshConfigs().catch(() => {})
              }}
            >
              <RefreshCw size={14} />{' '}
              {configsLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {configError && (
            <p className="config-load-error" role="alert">
              {configError}
            </p>
          )}
          {/* Configuration Status Grid */}
          {!configError && (
            <ConfigStatusGrid
              configuredModels={configuredModels}
              loading={configsLoading}
              onAddModel={handleAddModel}
              onAddExchange={handleAddExchange}
              configuredExchanges={configuredExchanges}
              exchangeAccountStates={exchangeAccountStates}
              accountStateError={accountStateError}
              onCheckAccounts={() => void refreshAccountStates()}
              isExchangeAccountStatesLoading={isExchangeAccountStatesLoading}
              visibleExchangeAddresses={visibleExchangeAddresses}
              copiedId={copiedId}
              language={language}
              getModelUsageInfo={getModelUsageInfo}
              getExchangeUsageInfo={getExchangeUsageInfo}
              onModelClick={handleModelClick}
              onExchangeClick={handleExchangeClick}
              onToggleExchangeAddress={toggleExchangeAddressVisibility}
              onCopyAddress={handleCopyAddress}
            />
          )}

          <section className="config-next">
            <span className="config-eyebrow">WHAT’S NEXT?</span>
            <h3>From connections to your first trade.</h3>
            <div>
              <button onClick={() => navigate(ROUTES.planning)}>
                <span>
                  <strong>Explore with the AI</strong>
                  <small>
                    Build plans with AI. Review and approve each trade yourself.
                  </small>
                </span>
                <ArrowUpRight size={18} />
              </button>
            </div>
          </section>
        </div>
      </div>
      {/* Model Configuration Modal */}
      {showModelModal && (
        <ModelConfigModal
          allModels={supportedModels}
          configuredModels={allModels}
          editingModelId={editingModel}
          initialModelId={initialModelId}
          onSave={handleSaveModelConfig}
          onDelete={handleDeleteModelConfig}
          onClose={() => {
            setShowModelModal(false)
            setEditingModel(null)
            setInitialModelId(null)
          }}
          language={language}
        />
      )}

      {/* Exchange Configuration Modal */}
      {showExchangeModal && (
        <ExchangeConfigModal
          allExchanges={allExchanges}
          editingExchangeId={editingExchange}
          initialExchangeType={initialExchangeType}
          onSave={handleSaveExchangeConfig}
          onDelete={handleDeleteExchangeConfig}
          onClose={() => {
            setShowExchangeModal(false)
            setEditingExchange(null)
            setInitialExchangeType(null)
          }}
          language={language}
        />
      )}
    </div>
  )
}
