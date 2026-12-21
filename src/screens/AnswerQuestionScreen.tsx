import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  Alert,
  ActivityIndicator,
  Platform,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { navigationRef } from '../services/navigationService';
import { useAuth } from '../contexts/AuthContext';
import {
  useAudioRecorder,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import Waveform from '../components/Waveform';
import CategoriesIcon from '../components/CategoriesIcon';
import { transcribeAudio, saveAnswers } from '../services/api';
import { SECTION_BOUNDARIES } from './SectionQuestionsScreen';
import { UNLOCK_THRESHOLD } from '../constants/unlock';

// Helper to determine which section a question belongs to
// Onboarding uses a 10-question set: 0-3 intro_identity, 4-8 interests, 9 community
function getSectionIdForQuestionIndex(index: number, isOnboarding: boolean): string {
  if (isOnboarding) {
    if (index <= 3) return 'intro_identity';
    if (index <= 8) return 'interests';
    return 'community';
  }
  if (index <= SECTION_BOUNDARIES.intro_identity.end) return 'intro_identity';
  if (index <= SECTION_BOUNDARIES.interests.end) return 'interests';
  if (index <= SECTION_BOUNDARIES.relationships.end) return 'relationships';
  return 'community';
}

export default function AnswerQuestionScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { auth } = useAuth();
  const { sectionId, questions, isFirstTimeOnboarding } = route.params;

  // Safety check
  if (!questions || questions.length === 0) {
    console.error('[AnswerScreen] No questions provided');
    navigation.goBack();
    return null;
  }

  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [recordingUri, setRecordingUri] = useState<string | null>(null);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  // NEW STATE - Input mode and transcript
  const [inputMode, setInputMode] = useState<'idle' | 'recording' | 'typing'>('idle');
  const [transcript, setTranscript] = useState<string | null>(null);
  const [isEditingTranscript, setIsEditingTranscript] = useState(false);
  const [editedTranscript, setEditedTranscript] = useState('');
  const [typedAnswer, setTypedAnswer] = useState('');
  const [totalAnswers, setTotalAnswers] = useState(0);

  // Use platform-specific recording presets
  // LOW_QUALITY may work better on Android emulator
  const recordingPreset = Platform.OS === 'android'
    ? RecordingPresets.LOW_QUALITY
    : RecordingPresets.HIGH_QUALITY;
  const recorder = useAudioRecorder(recordingPreset);
  const currentQuestion = questions[currentQuestionIndex];
  const isLastQuestion = currentQuestionIndex === questions.length - 1;

  useEffect(() => {
    const setupAudio = async () => {
      try {
        // Configure audio mode for recording
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          shouldPlayInBackground: false,
          interruptionModeAndroid: 'duckOthers', // Android-specific audio handling
          interruptionMode: 'mixWithOthers', // iOS behavior
        });

        // Request permissions
        const { granted } = await requestRecordingPermissionsAsync();
        setPermissionGranted(granted);

        // Select microphone input on Android
        if (granted && Platform.OS === 'android') {
          try {
            const inputs = await recorder.getAvailableInputs();

            const micInput = inputs.find(input =>
              input.name.toLowerCase().includes('mic') ||
              input.name.toLowerCase().includes('phone')
            );

            if (micInput) {
              await recorder.setInput(micInput);
            } else {
              console.warn('[AnswerScreen] No microphone input found, using default');
            }
          } catch (err) {
            console.warn('[AnswerScreen] Could not set audio input:', err);
          }
        }
      } catch (err) {
        console.error('Failed to setup audio', err);
      }
    };

    setupAudio();
  }, []);

  useEffect(() => {
    const loadTotalAnswers = async () => {
      const keys = await AsyncStorage.getAllKeys();
      const answerKeys = keys.filter((key) => key.startsWith('answer_'));
      setTotalAnswers(answerKeys.length);
    };
    loadTotalAnswers();
  }, [currentQuestionIndex]);

  const startRecording = async () => {
    try {
      if (!permissionGranted) {
        Alert.alert('Permission Required', 'Please allow microphone access to record audio');
        return;
      }

      setRecordingUri(null);
      await recorder.prepareToRecordAsync();
      recorder.record();
      setIsRecording(true);
    } catch (err) {
      console.error('Failed to start recording', err);
      // Reset to initial state on error
      setIsRecording(false);
      setRecordingUri(null);
      setTranscript(null);
      setInputMode('idle');
      Alert.alert('Error', 'Failed to start recording. Please try again.');
    }
  };

  const stopRecording = async () => {
    try {
      await recorder.stop();
      const uri = recorder.uri;
      setRecordingUri(uri || null);
      setIsRecording(false);

      // Immediately start transcribing after recording stops
      if (uri) {
        saveAnswer(uri);
      }
    } catch (err) {
      console.error('Failed to stop recording', err);
      // Reset to initial state on error
      setIsRecording(false);
      setRecordingUri(null);
      setTranscript(null);
      setInputMode('idle');
      Alert.alert('Error', 'Failed to stop recording. Please try again.');
    }
  };

  const handleTypeInstead = () => {
    setInputMode('typing');
    setRecordingUri(null);
    setTranscript(null);
  };

  const handleStartEditing = () => {
    if (!transcript) return;
    setIsEditingTranscript(true);
    setEditedTranscript(transcript);
  };

  const handleSaveEditedTranscript = () => {
    if (!editedTranscript.trim()) {
      Alert.alert('Empty Text', 'Please type something before saving');
      return;
    }
    setTranscript(editedTranscript.trim());
    setIsEditingTranscript(false);
    setEditedTranscript('');
  };

  const handleSaveTypedAnswer = async () => {
    if (!typedAnswer.trim()) {
      Alert.alert('Empty Answer', 'Please type an answer before continuing');
      return;
    }

    // Set transcript and proceed to Done flow
    setTranscript(typedAnswer.trim());
    setInputMode('idle');
  };

  const handleDone = async () => {
    if (!transcript) {
      Alert.alert('No Content', 'Please provide an answer before continuing');
      return;
    }

    try {
      const actualSectionId = sectionId === 'all'
        ? getSectionIdForQuestionIndex(currentQuestionIndex, isFirstTimeOnboarding)
        : sectionId;

      const ts = Date.now();
      const key = `answer_${actualSectionId}_${ts}`;
      const answerData = {
        sectionId: actualSectionId,
        question: currentQuestion,
        ...(recordingUri && { audioUri: recordingUri }),
        transcript: transcript.trim(),
        timestamp: new Date(ts).toISOString(),
      };

      await AsyncStorage.setItem(key, JSON.stringify(answerData));

      // Read all answers and sync to backend (fire-and-forget)
      const allKeys = await AsyncStorage.getAllKeys();
      const answerKeys = allKeys.filter((k) => k.startsWith('answer_'));
      const newTotal = answerKeys.length;
      setTotalAnswers(newTotal);

      if (auth.token) {
        const rawAnswers = await AsyncStorage.multiGet(answerKeys);
        const answers = rawAnswers
          .map(([, v]) => (v ? JSON.parse(v) : null))
          .filter(Boolean);
        saveAnswers(answers, auth.token); // intentionally not awaited
      }

      // When the user hits exactly UNLOCK_THRESHOLD answers, send them to Profile regardless of flow
      if (newTotal === UNLOCK_THRESHOLD) {
        if (isFirstTimeOnboarding) {
          await AsyncStorage.setItem('onboarding_completed', 'true');
        }
        navigationRef.navigate('MainTabs', { screen: 'Profile' });
        return;
      }

      // Graduate to main app at 2 answers during onboarding (before reaching UNLOCK_THRESHOLD)
      const GRADUATION_THRESHOLD = 2;
      if (isFirstTimeOnboarding && newTotal >= GRADUATION_THRESHOLD) {
        await AsyncStorage.setItem('onboarding_completed', 'true');
        navigationRef.navigate('MainTabs', { screen: 'Questions' });
        return;
      }

      if (isLastQuestion) {
        if (isFirstTimeOnboarding) {
          await AsyncStorage.setItem('onboarding_completed', 'true');
          navigationRef.navigate('MainTabs', { screen: 'Questions' });
        } else {
          await AsyncStorage.setItem(`section_${actualSectionId}_completed`, 'true');
          navigation.popToTop();
        }
      } else {
        setCurrentQuestionIndex((prev) => prev + 1);
        setRecordingUri(null);
        setTranscript(null);
        setInputMode('idle');
        setIsEditingTranscript(false);
        setEditedTranscript('');
        setTypedAnswer('');
      }
    } catch (err) {
      console.error('[AnswerScreen] Failed to save answer', err);
      Alert.alert('Error', 'Failed to save your answer');
    }
  };

  const saveAnswer = async (uri?: string) => {
    const audioUri = uri || recordingUri;

    if (!audioUri) {
      Alert.alert('No Recording', 'Please record your answer first');
      return;
    }

    try {
      // Validate file before transcription
      const fileInfo = await FileSystem.getInfoAsync(audioUri);

      if (!fileInfo.exists) {
        throw new Error('Recording file does not exist');
      }

      if (fileInfo.size === 0 || fileInfo.size < 1000) {
        throw new Error(`Recording file is invalid (size: ${fileInfo.size} bytes)`);
      }

      // Start transcription
      setIsTranscribing(true);
      const transcriptText = await transcribeAudio(audioUri);

      // NEW: Show transcript instead of auto-advancing
      setTranscript(transcriptText);
      setIsTranscribing(false);
      // User will now see transcript with "edit" link and "Done" button
    } catch (err) {
      console.error('[AnswerScreen] Failed to transcribe', err);
      // Reset to initial state on error
      setIsTranscribing(false);
      setRecordingUri(null);
      setTranscript(null);
      setInputMode('idle');
      setIsRecording(false);
      Alert.alert('Error', 'Failed to transcribe your answer. Please try again.');
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            if (isFirstTimeOnboarding) {
              navigationRef.navigate('MainTabs', { screen: 'Profile' });
            } else {
              navigation.goBack();
            }
          }}
        >
          <Feather name={isFirstTimeOnboarding ? 'x' : 'arrow-left'} size={24} color="#545454" />
        </TouchableOpacity>
        {totalAnswers > 0 && totalAnswers < UNLOCK_THRESHOLD && (
          <View style={styles.strengthIndicatorContainer}>
            <Text style={styles.questionCounter} maxFontSizeMultiplier={1.3}>
              Answer {UNLOCK_THRESHOLD - totalAnswers} more {UNLOCK_THRESHOLD - totalAnswers === 1 ? 'question' : 'questions'} to unlock your circles
            </Text>
          </View>
        )}
        {!isFirstTimeOnboarding && (
          <TouchableOpacity
            style={styles.categoriesButton}
            onPress={() => navigation.popToTop()}
          >
            <CategoriesIcon size={24} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Question at top */}
        <Text style={styles.question} maxFontSizeMultiplier={1.3}>{currentQuestion}</Text>

        {/* Center content area */}
        <View style={styles.centerContent}>
          {/* Recording UI - button stays in same position, changes color only */}
          {(inputMode === 'idle' && !recordingUri && !transcript && !isTranscribing) && (
            <View style={styles.recordButtonContainer}>
              <TouchableOpacity
                style={[
                  styles.recordButton,
                  isRecording && styles.recordingButton
                ]}
                onPress={isRecording ? stopRecording : startRecording}
              >
                <Feather
                  name={isRecording ? "square" : "mic"}
                  size={32}
                  color="white"
                />
              </TouchableOpacity>
              <Waveform isRecording={isRecording} />
              {isRecording && (
                <Text style={styles.centerHintText} maxFontSizeMultiplier={1.3}>Recording</Text>
              )}
              {isFirstTimeOnboarding && currentQuestionIndex === 0 && !isRecording && (
                <View style={styles.privacyBox}>
                  <Text style={styles.privacyLabel} maxFontSizeMultiplier={1.3}>We transcribe your audio to find connection points. We do not share or save your voice recording.</Text>
                </View>
              )}
              {!isRecording && (
                <View style={styles.hintTextContainer}>
                  <Text style={styles.buttonHintText} maxFontSizeMultiplier={1.3}>Tap to start recording or </Text>
                  <TouchableOpacity onPress={handleTypeInstead}>
                    <Text style={styles.typeLink} maxFontSizeMultiplier={1.3}>type instead</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* Transcribing - loader in center */}
          {isTranscribing && (
            <View style={styles.transcribingContainer}>
              <ActivityIndicator size="large" color="#0277BB" />
              <Text style={styles.centerHintText} maxFontSizeMultiplier={1.3}>Transcribing your answer...</Text>
            </View>
          )}

          {/* Transcript display - scrollable text */}
          {transcript && !isEditingTranscript && inputMode === 'idle' && (
            <View style={styles.transcriptWrapper}>
              <Text style={styles.transcriptLabel} maxFontSizeMultiplier={1.3}>Your response:</Text>
              <View style={styles.transcriptBox}>
                <Text style={styles.transcriptText} maxFontSizeMultiplier={1.3}>{transcript}</Text>
              </View>
            </View>
          )}

          {/* Editing transcript - text input */}
          {isEditingTranscript && (
            <View style={styles.editWrapper}>
              <Text style={styles.transcriptLabel} maxFontSizeMultiplier={1.3}>Your response:</Text>
              <TextInput
                style={styles.editTextInput}
                value={editedTranscript}
                onChangeText={setEditedTranscript}
                multiline
                autoFocus
                placeholder="Edit your answer..."
              />
            </View>
          )}

          {/* Typing mode - text input */}
          {inputMode === 'typing' && !transcript && (
            <TextInput
              style={styles.typeTextInput}
              value={typedAnswer}
              onChangeText={setTypedAnswer}
              multiline
              autoFocus
              placeholder="Type your answer here..."
            />
          )}
        </View>

        {/* Bottom area - status, links, buttons */}
        <View style={styles.bottomArea} pointerEvents="box-none">

          {/* Transcript shown - Next (primary) + Edit (secondary) */}
          {transcript && !isEditingTranscript && inputMode === 'idle' && (
            <>
              <TouchableOpacity style={styles.nextButton} onPress={handleDone}>
                <Text style={styles.nextButtonText} maxFontSizeMultiplier={1.3}>Next</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.editLinkButton, { alignSelf: 'center', marginTop: 12 }]}
                onPress={handleStartEditing}
              >
                <Text style={styles.editLinkText} maxFontSizeMultiplier={1.3}>Edit</Text>
              </TouchableOpacity>
            </>
          )}

          {/* Editing mode - Save/Cancel buttons */}
          {isEditingTranscript && (
            <View style={styles.editButtonRow}>
              <TouchableOpacity
                style={styles.cancelButton}
                onPress={() => {
                  setIsEditingTranscript(false);
                  setEditedTranscript('');
                }}
              >
                <Text style={styles.cancelButtonText} maxFontSizeMultiplier={1.3}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveButton}
                onPress={handleSaveEditedTranscript}
              >
                <Text style={styles.saveButtonText} maxFontSizeMultiplier={1.3}>Save</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Typing mode - Continue/Cancel buttons */}
          {inputMode === 'typing' && !transcript && (
            <View style={styles.editButtonRow}>
              <TouchableOpacity
                style={styles.cancelButton}
                onPress={() => {
                  setInputMode('idle');
                  setTypedAnswer('');
                }}
              >
                <Text style={styles.cancelButtonText} maxFontSizeMultiplier={1.3}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.continueButton}
                onPress={handleSaveTypedAnswer}
              >
                <Text style={styles.continueButtonText} maxFontSizeMultiplier={1.3}>Continue</Text>
              </TouchableOpacity>
            </View>
          )}

        </View>
      </ScrollView>
    </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFF7E6',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 24,
    position: 'relative',
  },
  backButton: {
    position: 'absolute',
    left: 20,
    top: 20,
    padding: 8,
    zIndex: 1,
  },
  categoriesButton: {
    position: 'absolute',
    right: 20,
    top: 20,
    padding: 8,
    zIndex: 1,
  },
  progress: {
    fontSize: 16,
    fontWeight: '500',
    fontFamily: 'Futura',
    color: '#545454',
    textAlign: 'center',
  },
  strengthIndicatorContainer: {
    alignItems: 'center',
    paddingHorizontal: 80,
    gap: 4,
  },
  questionCounter: {
    fontSize: 14,
    fontWeight: '500',
    fontFamily: 'Futura',
    color: '#BE9B51',
    textAlign: 'center',
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
  },
  contentContainer: {
    flexGrow: 1,
    paddingBottom: 8,
  },
  question: {
    fontSize: 22,
    fontWeight: '400',
    fontFamily: 'Futura',
    color: '#545454',
    textAlign: 'center',
    marginTop: 16,
    marginBottom: 16,
    paddingHorizontal: 20,
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 16,
  },
  bottomArea: {
    paddingTop: 20,
    paddingBottom: 40,
    alignItems: 'center',
    gap: 16,
    minHeight: 100,
  },
  // Containers
  recordButtonContainer: {
    alignItems: 'center',
    marginTop: 20,
    minHeight: 180,
  },
  playbackContainer: {
    alignItems: 'center',
  },
  transcribingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  transcriptWrapper: {
    width: '100%',
    paddingHorizontal: 20,
  },
  transcriptBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    marginTop: 8,
  },
  editWrapper: {
    width: '100%',
    paddingHorizontal: 20,
  },

  // Buttons
  recordButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#0277BB',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.3,
    shadowRadius: 4.65,
    elevation: 8,
  },
  recordingButton: {
    backgroundColor: '#FE6627',
  },
  playButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#10b981',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.3,
    shadowRadius: 4.65,
    elevation: 8,
  },

  // Text elements
  privacyBox: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 20,
    marginTop: 24,
  },
  privacyLabel: {
    fontSize: 16,
    fontWeight: '500',
    fontFamily: 'Futura',
    color: '#545454',
    textAlign: 'center',
    lineHeight: 22,
  },
  hintTextContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
  },
  buttonHintText: {
    fontSize: 14,
    fontFamily: 'Futura',
    color: '#545454',
  },
  typeLink: {
    fontSize: 14,
    fontFamily: 'Futura',
    color: '#0277BB',
    textDecorationLine: 'underline',
  },
  centerHintText: {
    fontSize: 14,
    fontFamily: 'Futura',
    color: '#545454',
    marginTop: 16,
    textAlign: 'center',
  },
  transcriptLabel: {
    fontSize: 16,
    fontWeight: '400',
    fontFamily: 'Futura',
    color: '#545454',
    marginBottom: 8,
    textAlign: 'center',
  },
  transcriptText: {
    fontSize: 16,
    fontFamily: 'Futura',
    lineHeight: 24,
    color: '#545454',
    textAlign: 'left',
    marginBottom: 12,
  },
  editLinkCenter: {
    alignSelf: 'center',
    marginTop: 8,
    padding: 8,
  },
  editLinkButton: {
    alignSelf: 'flex-start',
    marginTop: 8,
    padding: 4,
  },
  editLinkText: {
    fontSize: 14,
    fontFamily: 'Futura',
    color: '#BE9B51',
    textDecorationLine: 'underline',
  },
  bottomLinkText: {
    fontSize: 14,
    fontFamily: 'Futura',
    color: '#BE9B51',
    textDecorationLine: 'underline',
  },
  fineTuneMessage: {
    fontSize: 12,
    fontFamily: 'Futura',
    color: '#BE9B51',
    textAlign: 'center',
    paddingHorizontal: 40,
  },

  // Text inputs
  editTextInput: {
    width: '100%',
    minHeight: 200,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E0D3',
    borderRadius: 20,
    padding: 20,
    fontSize: 16,
    fontFamily: 'Futura',
    color: '#545454',
    textAlignVertical: 'top',
    marginTop: 8,
  },
  typeTextInput: {
    width: '100%',
    minHeight: 200,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E0D3',
    borderRadius: 20,
    padding: 16,
    fontSize: 16,
    fontFamily: 'Futura',
    color: '#545454',
    textAlignVertical: 'top',
  },

  // Bottom buttons
  finishButton: {
    backgroundColor: '#3b82f6',
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 48,
    alignItems: 'center',
    minWidth: 200,
  },
  finishButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
  editButton: {
    flex: 1,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#d1d5db',
    alignItems: 'center',
  },
  editButtonText: {
    color: '#6b7280',
    fontWeight: '600',
    fontSize: 16,
  },
  doneButton: {
    flex: 1,
    padding: 14,
    borderRadius: 20,
    backgroundColor: '#3b82f6',
    alignItems: 'center',
  },
  doneButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
  nextButton: {
    backgroundColor: '#0277BB',
    borderRadius: 20,
    paddingVertical: 16,
    marginHorizontal: 20,
    paddingHorizontal: 48,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  nextButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontFamily: 'Futura',
    fontWeight: '700',
  },
  editButtonRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  cancelButton: {
    flex: 1,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E7E0D3',
    alignItems: 'center',
  },
  cancelButtonText: {
    color: '#545454',
    fontWeight: '600',
    fontFamily: 'Futura',
    fontSize: 16,
  },
  saveButton: {
    flex: 1,
    padding: 14,
    borderRadius: 20,
    backgroundColor: '#0277BB',
    alignItems: 'center',
  },
  saveButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontFamily: 'Futura',
    fontSize: 16,
  },
  continueButton: {
    flex: 1,
    padding: 14,
    borderRadius: 20,
    backgroundColor: '#0277BB',
    alignItems: 'center',
  },
  continueButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontFamily: 'Futura',
    fontSize: 16,
  },
  navControls: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 20,
    paddingBottom: 8,
  },
  navButton: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#d1d5db',
    backgroundColor: 'white',
    alignItems: 'center',
  },
  navButtonActive: {
    borderColor: '#84cc16',
    backgroundColor: '#f7fee7',
  },
  navButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#6b7280',
  },
  navButtonTextActive: {
    color: '#84cc16',
  },
  viewProfileLink: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  viewProfileLinkText: {
    fontSize: 16,
    fontWeight: '500',
    fontFamily: 'Futura',
    color: '#BE9B51',
    textDecorationLine: 'underline',
  },
});