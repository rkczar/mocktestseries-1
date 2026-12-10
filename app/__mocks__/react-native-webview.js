// Jest has no native RNCWebView module: a View stand-in that keeps every prop for assertions.
const { View } = require('react-native');
const React = require('react');

const WebView = (props) => React.createElement(View, props);
module.exports = { __esModule: true, WebView, default: WebView };
